const tslgLogger = require('../../../utils/logger');

class Teamcity {
    constructor(db, integration) {
        this.db = db
        this.integration = integration
    }

    main = async ({ task, taskService }) => {
        const variables  = task.variables.getAll()
        const model = variables.model;
        const stage = variables.stage;
        console.sys(`Teamcity model ${stage}`)
        let currentStep = 'init';

        tslgLogger.info('Teamcity main started', 'TeamcityMainStart', null, {
            modelId: model,
            stage,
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
                .modelGet(model)
                .then(d => d.rows[0])

            if (!model_entity) {
                const notFoundError = new Error(`Model not found in DB: ${model}`);
                notFoundError.code = 'MODEL_NOT_FOUND';
                throw notFoundError;
            }

            console.sys(`Teamcity model ${model}`)

            const alias = `model${model_entity.ROOT_MODEL_ID}-v${model_entity.MODEL_VERSION}`
            currentStep = 'teamcityStart';
            const status = await this.integration
                .teamcity
                .start({
                    alias,
                    ID: model,
                    messageName: "teamcity_status",
                    processInstanceId: task.processInstanceId,
                    stage,
                    lang: variables.model_lang
                })

            console.sys(`${alias} teamcity status ${status}`)
            currentStep = 'complete';
            await taskService.complete(task)

            tslgLogger.info('Teamcity main completed', 'TeamcityMainSuccess', null, {
                modelId: model,
                alias,
                stage,
                status,
                taskId: task.id,
                processInstanceId: task.processInstanceId,
            });
        }
        catch(e){
            console.sys(e);
            tslgLogger.error(`Teamcity main failed for model ${model}`, 'ОшибкаTeamcityMain', e, {
                modelId: model,
                stage,
                taskId: task.id,
                processInstanceId: task.processInstanceId,
                taskDefinitionKey: task.taskDefinitionKey,
                retries: task.retries,
                lockExpirationTime: task.lockExpirationTime,
                step: currentStep,
                errorCode: e.code,
                errorStatus: e.status,
                errorSystem: e.system,
                errorCause: e.cause ? String(e.cause) : undefined,
            });
            await taskService.handleFailure(task, {
                errorMessage: e.message,
                errorDetails: e.stack,
                retries: 0,
            });
        }
    }

    publish = async ({task, taskService}) => {
        const variables  = task.variables.getAll()
        const model = variables.model
        console.sys(`Teamcity publish ${model}`)
        let currentStep = 'init';

        tslgLogger.info('Teamcity publish started', 'TeamcityPublishStart', null, {
            modelId: model,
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
                .modelGet(model)
                .then(d => d.rows[0])

            if (!model_entity) {
                const notFoundError = new Error(`Model not found in DB: ${model}`);
                notFoundError.code = 'MODEL_NOT_FOUND';
                throw notFoundError;
            }

            const alias = `model${model_entity.ROOT_MODEL_ID}-v${model_entity.MODEL_VERSION}`
            currentStep = 'teamcityPublish';
            const status = await this.integration
                .teamcity
                .publish({
                    messageName: "teamcity_publish",
                    processInstanceId: task.processInstanceId,
                    alias,
                    imageSumNexusAddr: Buffer.from(variables.model_image_nexus_link).toString('utf-8'),
                    ID: model,
                    //dockerCfgBitbucketAddr: variables.doc_rest_service,
                    containerCfgBitbucketAddr: Buffer.from(variables.container_cfg_file).toString('utf-8')
                })
            console.sys(`${alias} teamcity status ${status}`)
            currentStep = 'complete';
            await taskService.complete(task)

            tslgLogger.info('Teamcity publish completed', 'TeamcityPublishSuccess', null, {
                modelId: model,
                alias,
                status,
                taskId: task.id,
                processInstanceId: task.processInstanceId,
            });
        }
        catch(e){
            console.sys(e);
            tslgLogger.error(`Teamcity publish failed for model ${model}`, 'ОшибкаTeamcityPublish', e, {
                modelId: model,
                taskId: task.id,
                processInstanceId: task.processInstanceId,
                taskDefinitionKey: task.taskDefinitionKey,
                retries: task.retries,
                lockExpirationTime: task.lockExpirationTime,
                step: currentStep,
                errorCode: e.code,
                errorStatus: e.status,
                errorSystem: e.system,
                errorCause: e.cause ? String(e.cause) : undefined,
            });
            await taskService.handleFailure(task, {
                errorMessage: e.message,
                errorDetails: e.stack,
                retries: 0,
            });
        }
    }
}

module.exports = Teamcity