const { Variables } = require("camunda-external-task-client-js");
const tslgLogger = require('../../../utils/logger');

class Git {
    constructor(db, integration) {
        this.db = db
        this.integration = integration
    }

    firstValidationLinks = async ({ task, taskService }) => {
        const variables = task.variables.getAll();
        let currentStep = 'init';

        tslgLogger.info(`Получение ссылок на валидацию для модели`, 'ПолучениеСсылокВалидации', {
            modelId: variables.model,
            taskId: task.id,
            processInstanceId: task.processInstanceId,
            taskDefinitionKey: task.taskDefinitionKey,
            retries: task.retries,
            lockExpirationTime: task.lockExpirationTime,
        });

        try {
            currentStep = 'modelGet';
            const model_entity = await this.db
                .integration
                .modelGet(variables.model)
                .then(d => d.rows[0]);

            if (!model_entity) {
                const notFoundError = new Error(`Model not found in DB: ${variables.model}`);
                notFoundError.code = 'MODEL_NOT_FOUND';
                throw notFoundError;
            }

            const alias = `model${model_entity.ROOT_MODEL_ID}-v${model_entity.MODEL_VERSION}`;
            const processVariables = new Variables();

            tslgLogger.info(`Поиск ссылок для модели: ${alias}`, 'ПоискСсылокGit', {
                modelId: variables.model,
                taskId: task.id,
                processInstanceId: task.processInstanceId,
                alias,
                filesPresent: {
                    report: !!variables.first_auto_validation_report,
                    result: !!variables.first_auto_validation_result,
                },
                files: {
                    report: variables.first_auto_validation_report,
                    result: variables.first_auto_validation_result
                }
            });

            currentStep = 'reportLink';
            const first_auto_validation_report = await this.integration
                .git
                .getFileLink({model: alias, name: variables.first_auto_validation_report})

            currentStep = 'resultLink';
            const first_auto_validation_result = await this.integration
                .git
                .getFileLink({model: alias, name: variables.first_auto_validation_result})

            processVariables.setAll({
                first_auto_validation_report: first_auto_validation_report.file_link,
                first_auto_validation_result: first_auto_validation_result.file_link
            });

            currentStep = 'complete';
            await taskService.complete(task, processVariables);

            tslgLogger.info(`Ссылки на валидацию получены для модели: ${alias}`, 'УспехПолученияСсылок', {
                modelId: variables.model,
                taskId: task.id,
                processInstanceId: task.processInstanceId,
                alias,
                reportLink: first_auto_validation_report.file_link,
                resultLink: first_auto_validation_result.file_link
            });

        } catch (error) {
            if (process.env.NODE_ENV !== 'production') {
                const debugMessage = `Ошибка получения ссылок на валидацию для модели: ${variables.model}`;
                const debugData = {
                    modelId: variables.model,
                    taskId: task.id,
                    error: error.message
                };
                tslgLogger.debug(debugMessage, 'Отладка', debugData);
            }
            tslgLogger.error(`Ошибка получения ссылок на валидацию для модели: ${variables.model}`, 'ОшибкаПолученияСсылок', error, {
                modelId: variables.model,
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
    }
}

module.exports = Git;