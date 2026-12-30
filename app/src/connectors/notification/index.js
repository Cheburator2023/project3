const scheduler = require('node-schedule');
const rule = new scheduler.RecurrenceRule();
const tslgLogger = require('../../utils/logger');
const { runWithRootSpan, getTracingIds} = require('../../utils/tracingContext');

// your timezone
rule.tz = 'Europe/Moscow';

// Set hour
rule.hour = 09;
// Set minute
rule.minute = 00;
// Set second
rule.second = 00;
// Days of week
rule.dayOfWeek = new scheduler.Range(0,5);

const NOTIFICATION_ENABLED = String(process.env.NOTIFICATION_ENABLED || '').toLowerCase() === 'true';

module.exports = async (db, bpmn, integration) => {
    if (!NOTIFICATION_ENABLED) {
        tslgLogger.info(
            'Рассылка уведомлений отключена',
            'NotificationScheduler',
            {
                enabled: false,
                rawValue: process.env.NOTIFICATION_ENABLED,
            }
        );
        return null;
    }

    const checkRoleForLeadGroup = role => role?.indexOf('lead') === role.length - 4;

    const getUsers = async () => {
        const users = new Map();

        await db.user.all().then(res => res
            .forEach(({ USERNAME, ROLE, MODEL_ID }) => {
                if (checkRoleForLeadGroup(ROLE)) {
                    const prevUserModels = users.get(USERNAME) ?? [];
                    const newUserModel = {
                        modelId: MODEL_ID,
                        role: ROLE,
                    }

                    users.set(USERNAME, [...prevUserModels, newUserModel]);
                }
            })
        );

        return users;
    }

    const getUsersWithTasks = (usersMap, tasksWithModelInfo) => {
        const newUsersMap = new Map();

        Array.from(usersMap).forEach(([ username, userModels ]) => {
            const userTasks = tasksWithModelInfo.filter(({
                                                             MODEL_ID: taskModelId,
                                                             USER_GROUPS: taskRoles
                                                         }) =>
                userModels.find(({ modelId, role }) => modelId === taskModelId && taskRoles.includes(role))
            );

            if (userTasks.length) {
                newUsersMap.set(username, userTasks);
            } else {
                tslgLogger.debug('Пользователь без задач', 'ФильтрацияПользователей', {
                    username,
                    userModelsCount: userModels.length,
                    tasksCount: tasksWithModelInfo.length,
                });
            }
        });

        return newUsersMap;
    }

    const getTasksWithModelInfo = ({ dbTasks, dbModels, camundaTasks }) => {
        const skipped = [];
        const tasks = camundaTasks.reduce((acc, { taskDefinitionKey, processInstanceId, id: camundaTaskId }) => {
            const dbTask = dbTasks.find(({ TASK_ID }) => TASK_ID === taskDefinitionKey);
            const dbModel = dbModels.find(({ BPMN_INSTANCE_ID }) => BPMN_INSTANCE_ID === processInstanceId);

            if (dbTask && dbModel) {
                acc.push({
                    ...dbTask,
                    ...dbModel,
                    USER_GROUPS: dbTask.USER_GROUPS.split(',').map(role => role.trim()),
                });
            } else {
                skipped.push({
                    taskDefinitionKey,
                    processInstanceId,
                    camundaTaskId: camundaTaskId || null,
                    hasDbTask: !!dbTask,
                    hasDbModel: !!dbModel,
                    reason: !dbTask && !dbModel ? 'no_task_no_model'
                        : !dbTask ? 'no_task' : 'no_model',
                });
            }
            return acc;
        }, []);

        tslgLogger.warn('Агрегированная статистика по задачам с информацией о моделях', 'ПропускЗадачи', null, {
            total: camundaTasks.length,
            matched: tasks.length,
            skipped: skipped.length,
            skippedReasons: skipped.reduce((acc, s) => {
                acc[s.reason] = (acc[s.reason] || 0) + 1;
                return acc;
            }, {}),
            skippedSample: skipped.slice(0, 20),
        });

        return tasks;
    };

    const getUserEmail = async (username) => {
        try {
            const userList = await integration.keycloak.getUsersByUsername(username);

            if (userList.length !== 1) {
                tslgLogger.warn('Не найдено однозначного пользователя Keycloak', 'ПолучениеEmail', null, {
                    username,
                    userListLength: userList.length,
                });
                return null;
            }

            const userInfo = await integration.keycloak.getUser(userList[0].id);

            if (!userInfo?.email) {
                tslgLogger.warn('У пользователя Keycloak отсутствует email', 'ПолучениеEmail', null, {
                    username,
                    userId: userList[0].id,
                });
                return null;
            }

            return userInfo.email;
        } catch (error) {
            tslgLogger.warn('Не удалось получить email пользователя', 'ПолучениеEmail', error, {
                username,
            });
            return null;
        }
    }

    const getUsersEmails = async (usersWithTasks) =>
        new Map(
            await Promise.all(
                Array.from(usersWithTasks)
                    .map(async ([ username ]) => [ username, await getUserEmail(username) ])

            ).then(res => res.filter(([ username, email ]) => {
                if (!email) {
                    tslgLogger.warn('Пользователь исключён из рассылки: нет email', 'ФильтрацияEmail', null, {
                        username,
                    });
                    return false;
                }
                return true;
            }))
        );

    const getArguments = (camundaTasks) => {
        const bpmnInstancesIdsSet = new Set();
        const tasksIdsSet = new Set();

        camundaTasks.forEach(({ processInstanceId, taskDefinitionKey }) => {
            bpmnInstancesIdsSet.add(processInstanceId);
            tasksIdsSet.add(taskDefinitionKey);
        })

        return {
            bpmnInstancesIds: Array.from(bpmnInstancesIdsSet),
            tasksIds: Array.from(tasksIdsSet),
        }
    }

    return scheduler.scheduleJob(rule, async function () {
        await runWithRootSpan('notification', async () => {
            const traceIds = getTracingIds();
            tslgLogger.info(
                `Notification task started with traceId=${traceIds.traceId}, spanId=${traceIds.spanId}`,
                'NotificationScheduler'
            );
            let currentStep = 'init';
            try {
                tslgLogger.sys('Запуск рассылки уведомлений лидам о неразобранных задачах');

                currentStep = 'camunda';
                // Get tasks from camunda
                const camundaTasks = await bpmn.allNotAssignedTasks();
                tslgLogger.info(`Получено задач из Camunda: ${camundaTasks.length}`, 'РассылкаУведомлений', {
                    step: currentStep,
                    tasksCount: camundaTasks.length,
                });

                // Prepare arguments for db requests
                const { tasksIds, bpmnInstancesIds } = getArguments(camundaTasks);

                currentStep = 'dbTasks';
                // Get tasks from db
                const dbTasks = await db.task.tasksByIds(tasksIds);
                tslgLogger.info(`Получено задач из БД: ${dbTasks.length}`, 'РассылкаУведомлений', {
                    step: currentStep,
                    tasksCount: dbTasks.length,
                    requestedIdsCount: tasksIds.length,
                });

                currentStep = 'dbModels';
                // Get model info
                const dbModels = await db.card.modelsByBpmnIds(bpmnInstancesIds);
                tslgLogger.info(`Получено моделей из БД: ${dbModels.length}`, 'РассылкаУведомлений', {
                    step: currentStep,
                    modelsCount: dbModels.length,
                    requestedIdsCount: bpmnInstancesIds.length,
                });

                currentStep = 'tasksWithModelInfo';
                // Add model information to db task
                const tasksWithModelInfo = getTasksWithModelInfo({ dbTasks, dbModels, camundaTasks });
                tslgLogger.info(`Сформировано задач с информацией о моделях: ${tasksWithModelInfo.length}`, 'РассылкаУведомлений', {
                    step: currentStep,
                    tasksCount: tasksWithModelInfo.length,
                    totalCamundaTasks: camundaTasks.length,
                });

                currentStep = 'getUsers';
                // Get lead users with assigned models
                const usersMap = await getUsers();
                tslgLogger.info(`Найдено лидов: ${usersMap.size}`, 'РассылкаУведомлений', {
                    step: currentStep,
                    usersCount: usersMap.size,
                });

                currentStep = 'getUsersWithTasks';
                // Add tasks to users
                const usersWithTasks = getUsersWithTasks(usersMap, tasksWithModelInfo);
                tslgLogger.info(`Лидов с задачами: ${usersWithTasks.size}`, 'РассылкаУведомлений', {
                    step: currentStep,
                    usersCount: usersWithTasks.size,
                });

                currentStep = 'getUsersEmails';
                // Get users emails map
                const usersEmailsMap = await getUsersEmails(usersWithTasks);
                tslgLogger.info(`Лидов с email: ${usersEmailsMap.size}`, 'РассылкаУведомлений', {
                    step: currentStep,
                    usersCount: usersEmailsMap.size,
                    usersWithTasksCount: usersWithTasks.size,
                });

                currentStep = 'smtp';
                // Send email
                Array.from(usersEmailsMap).forEach(([username, email]) => {
                    const userTasks = usersWithTasks.get(username);
                    const tasksForEmail = userTasks
                        .map((task) => {
                            if (!task || task.ROOT_MODEL_ID === undefined) {
                                tslgLogger.warn('Задача без ROOT_MODEL_ID', 'ПропускЗадачи', null, {
                                    username,
                                    task,
                                });
                                return null;
                            }
                            const { TASK_NAME, ROOT_MODEL_ID, MODEL_VERSION } = task;
                            return `Задача: ${TASK_NAME}. Модель: ${ROOT_MODEL_ID}-v${MODEL_VERSION}.`;
                        })
                        .filter(Boolean);

                    if (!tasksForEmail.length) {
                        tslgLogger.warn('Нет задач для формирования email', 'ПропускEmail', null, {
                            username,
                            email,
                            userTasksCount: userTasks?.length || 0,
                        });
                        return;
                    }

                    integration.smtp.email({
                        to: [email],
                        subject: `СУМ. Задачи в работе.`,
                        text_content: tasksForEmail.join('\r\n')
                    }).then(() => {
                        tslgLogger.info(`Отправлено уведомление лиду: ${username}`, 'РассылкаУведомлений', {
                            step: currentStep,
                            email,
                            tasksCount: userTasks.length
                        });
                    }).catch((smtpError) => {
                        tslgLogger.error('Ошибка отправки email', 'ОшибкаSMTP', smtpError, {
                            step: currentStep,
                            username,
                            email,
                            tasksCount: userTasks.length,
                        });
                    });
                });

                tslgLogger.sys(`Рассылка уведомлений лидам о неразобранных задачах завершена. Отправлено уведомлений: ${usersEmailsMap.size}`);
            } catch (error) {
                const wrapped = new Error(`Notification dispatch failed at step "${currentStep}": ${error.message}`);
                wrapped.cause = error;
                wrapped.code = error.code;
                wrapped.status = error.status;
                wrapped.system = error.system;
                wrapped.stack = error.stack;
                tslgLogger.error('Ошибка при рассылке уведомлений', 'ОшибкаРассылки', wrapped, {
                    step: currentStep,
                });
            }
        });
    });
}
