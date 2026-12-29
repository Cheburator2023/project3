const { Variables } = require('camunda-external-task-client-js');
const tslgLogger = require('../../../utils/logger');
const auditClient = require('../../../utils/audit/auditClient');
const AuditInitiatorHelper = require('../../../utils/audit/auditInitiatorHelper');

class AutoMl {
    constructor(db, integration, bpmn) {
        this.db = db;
        this.integration = integration;
        this.bpmn = bpmn;
    }

    createModel = async ({ task, taskService }) => {
        const vars = task.variables.getAll();

        /* BASIC VARIABLES */
        const MODEL_DESC = 'AutoML';
        const { modeldev_name } = vars;

        const initiatorInfo = AuditInitiatorHelper.buildFromTaskVariables(vars, {
            channel: 'service',
            url: 'AutoMl/createModel',
            method: 'CREATE_MODEL',
        });
        let correlationId;
        let currentStep = 'init';

        tslgLogger.info(`Импорт модели из системы AutoML. ${modeldev_name}`, 'ИмпортAutoML', {
            modelName: modeldev_name,
            taskId: task.id,
            processInstanceId: task.processInstanceId,
            taskDefinitionKey: task.taskDefinitionKey,
            retries: task.retries,
            lockExpirationTime: task.lockExpirationTime,
            initiatorSub: initiatorInfo.sub,
            initiatorRealm: initiatorInfo.realm,
        });

        try {
            /* GET LIST OF ARTEFACTS */
            currentStep = 'artefacts';
            const artefacts = await this.db.artefact.list();

            currentStep = 'auditStart';
            correlationId = await auditClient.start('SUMD_CREATEMODEL', initiatorInfo, {
                modelId: task.variables.get("model"),
                modelName: task.variables.get("modelName"),
                taskId: task.id, });

            currentStep = 'bpmnStart';
            /* NEW CAMUNDA INSTANCE */
            const instance = await this.bpmn.start(
                'main',
                JSON.stringify({
                    variables: {
                        ...artefacts.reduce((prev, a) => ({
                            ...prev,
                            [a.ARTEFACT_TECH_LABEL]: {
                                value: 'empty',
                            },
                        }), {}),
                        terminate_after_integration: {
                            value: true,
                        },
                    },
                })
            );

            currentStep = 'rootModel';
            /* FIND ROOT MODEL */
            const rootModel = await this.db.card.autoMLRootModel({
                MODEL_NAME: modeldev_name,
                MODEL_DESC,
            });

            currentStep = 'dbInsert';
            /* INSERT TO DB */
            await this.db.card.new({
                MODEL_ID: instance.id,
                MODEL_NAME: modeldev_name,
                PARENT_MODEL_ID: rootModel,
                MODEL_DESC,
            });

            currentStep = 'dbInfo';
            /* GET MODEL FROM DB */
            const model = await this.db.card.info({
                MODEL_ID: instance.id,
            });
            currentStep = 'dbInstance';
            await this.db.instance.new({
                model: model.MODEL_ID,
                instance: model.MODEL_ID,
                key: 'initialization',
            });

            const alias = `model${model.ROOT_MODEL_ID}-v${model.MODEL_VERSION}`;

            currentStep = 'gitProject';
            /* CREATE GIT REPO AND PROJECT */
            await this.integration.git.project(alias).catch(() => null);
            currentStep = 'gitRepo';
            await this.integration.git.repo(alias).catch(() => null);

            /* RETURN MODEL_ID TO CAMUNDA */
            const processVariables = new Variables();
            processVariables.setAll({
                model: model.MODEL_ID,
            });

            currentStep = 'complete';
            /* COMPLETE CAMUNDA EXTERNAL TASK */
            await taskService.complete(task, processVariables);

            currentStep = 'auditSuccess';
            // Отправка аудита: успешное создание модели
            await auditClient.success('SUMD_CREATEMODEL', correlationId, initiatorInfo, {
                modelId: task.variables.get("model"),
                modelName: task.variables.get("modelName"),
                taskId: task.id,
            });
            tslgLogger.info(`Модель AutoML создана успешно: ${alias}`, 'СозданиеAutoML', {
                modelId: model.MODEL_ID,
                alias,
                taskId: task.id,
                processInstanceId: task.processInstanceId,
            });
        } catch (error) {
            await auditClient.failure('SUMD_CREATEMODEL', correlationId, error, initiatorInfo, {
                modelId: task.variables.get("model"),
                modelName: task.variables.get("modelName"),
                taskId: task.id,
                error: error.message
            });
            tslgLogger.error(`Ошибка создания модели AutoML: ${modeldev_name}`, 'ОшибкаAutoML', error, {
                modelId: task.variables.get("model"),
                modelName: modeldev_name,
                taskId: task.id,
                processInstanceId: task.processInstanceId,
                taskDefinitionKey: task.taskDefinitionKey,
                retries: task.retries,
                lockExpirationTime: task.lockExpirationTime,
                step: currentStep,
                errorCode: error.code,
                errorStatus: error.status,
                errorSystem: error.system,
                errorCause: error.cause ? String(error.cause) : undefined,
            });
            await taskService.handleFailure(task, {
                errorMessage: error.message,
                errorDetails: error.stack,
                retries: 0,
            });
            throw error;
        }
    };

    addArtefact = async ({ task, taskService }) => {
        const vars = task.variables.getAll();

        /* DB MODEL_ID */
        const { model } = vars;
        let currentStep = 'init';

        tslgLogger.info(`Добавление артефактов к модели: ${model}`, 'ДобавлениеАртефактов', {
            modelId: model,
            taskId: task.id,
            processInstanceId: task.processInstanceId,
            taskDefinitionKey: task.taskDefinitionKey,
            retries: task.retries,
            lockExpirationTime: task.lockExpirationTime,
        });

        try {
            /* INSERT ARTEFACTS */
            /* ARTEFACTS MAPPING */
            currentStep = 'artefactMapping';
            const artefactMapping = Object.keys(vars)
                .filter((key) => key !== 'model')
                .map((key) => {
                    const [type, tech] = key.split('::');

                    /* DROPDOWN VALUE */
                    if (tech && type === 'd') {
                        return {
                            MODEL_ID: model,
                            ARTEFACT_TECH_LABEL: tech,
                            ARTEFACT_VALUE_ID: vars[key],
                            ARTEFACT_STRING_VALUE: null,
                        };
                    }

                    /* ANOTHER TYPE */
                    return {
                        MODEL_ID: model,
                        ARTEFACT_TECH_LABEL: key,
                        ARTEFACT_VALUE_ID: null,
                        ARTEFACT_STRING_VALUE: vars[key],
                    };
                });

            tslgLogger.debug('Сформирован artefactMapping', 'Отладка', {
                modelId: model,
                taskId: task.id,
                keysCount: artefactMapping.length,
                keysSample: Object.keys(vars).slice(0, 10),
            });

            /* MODIFY MAIN PROCESS */
            currentStep = 'forwardMVP';
            tslgLogger.info(`Переход бизнес процесса на шаг: integration. Модель: ${model}`, 'ИнтеграцияAutoML', {
                modelId: model,
                taskId: task.id,
                processInstanceId: task.processInstanceId,
                taskDefinitionKey: task.taskDefinitionKey,
                artefactsCount: artefactMapping.length
            });

            await this.bpmn.forwardMVP(model, vars);

            currentStep = 'techAdd';
            /* ADD TECH ARTEFACTS TO DB */
            await this.db.artefact.techAdd(artefactMapping);

            currentStep = 'complete';
            /* COMPLETE CAMUNDA EXTERNAL TASK */
            await taskService.complete(task);

            tslgLogger.info(`Артефакты добавлены к модели: ${model}`, 'УспехДобавленияАртефактов', {
                modelId: model,
                artefactsCount: artefactMapping.length,
                taskId: task.id,
                processInstanceId: task.processInstanceId,
            });

        } catch (error) {
            if (process.env.NODE_ENV !== 'production') {
                const debugMessage = `Ошибка добавления артефактов к модели: ${model} - ${error.message}`;
                const debugData = {
                    modelId: model,
                    taskId: task.id
                };
                tslgLogger.debug(debugMessage, 'Отладка', debugData);
            }
            tslgLogger.error(`Ошибка добавления артефактов к модели: ${model}`, 'ОшибкаДобавленияАртефактов', error, {
                modelId: model,
                taskId: task.id,
                processInstanceId: task.processInstanceId,
                taskDefinitionKey: task.taskDefinitionKey,
                retries: task.retries,
                lockExpirationTime: task.lockExpirationTime,
                step: currentStep,
                errorCode: error.code,
                errorStatus: error.status,
                errorSystem: error.system,
                errorCause: error.cause ? String(error.cause) : undefined,
            });
            await taskService.handleFailure(task, {
                errorMessage: error.message,
                errorDetails: error.stack,
                retries: 0,
            });
            throw error;
        }
    };
}

module.exports = AutoMl;
