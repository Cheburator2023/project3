const tslgLogger = require('../../../utils/logger');
const auditClient = require('../../../utils/audit/auditClient');
const AuditInitiatorHelper = require('../../../utils/audit/auditInitiatorHelper');

class Kafka {
  constructor(db, integration) {
    this.db = db;
    this.integration = integration;
  }
  kafka_createNewStrategy = async ({ task, taskService }) => {
    const variables = task.variables.getAll();

    const initiator = AuditInitiatorHelper.buildFromTaskVariables(variables, {
      channel: 'service',
      method: 'kafka_createNewStrategy',
    });
    let correlationId;
    let currentStep = 'init';

    tslgLogger.info(`Создание новой стратегии через Kafka`, 'СозданиеСтратегииKafka', {
      modelId: variables.model,
      taskId: task.id,
      processInstanceId: task.processInstanceId,
      taskDefinitionKey: task.taskDefinitionKey,
      retries: task.retries,
      lockExpirationTime: task.lockExpirationTime,
      initiatorSub: initiator.sub,
      initiatorRealm: initiator.realm,
    });

    try {
      currentStep = 'auditStart';
      correlationId = await auditClient.start('SUMD_CREATEMODEL', initiator, {
        modelId: task.variables.get("model"),
        modelName: task.variables.get("modelName"),
        taskId: task.id,
      });
      currentStep = 'modelGet';
      const model_entity = await this.db.integration
          .modelGet(variables.model)
          .then((d) => d.rows[0]);

      if (!model_entity) {
        const notFoundError = new Error(`Model not found in DB: ${variables.model}`);
        notFoundError.code = 'MODEL_NOT_FOUND';
        throw notFoundError;
      }

      const alias = `model${model_entity.ROOT_MODEL_ID}-v${model_entity.MODEL_VERSION}`;

      tslgLogger.info(`Отправка сообщения в Kafka для модели ${alias}`, 'ОтправкаKafka', {
        modelId: variables.model,
        taskId: task.id,
        processInstanceId: task.processInstanceId,
        alias,
        command: "createNewStrategy"
      });

      currentStep = 'kafkaMessage';
      const status = await this.integration.kafka.message({
        command: "createNewStrategy",
        modelAlias: alias,
        service: {
          modelName: Buffer.from(model_entity.MODEL_NAME).toString("utf-8"),
          usingMode: Buffer.from(variables.using_mode).toString("utf-8"),
          modelDesc: Buffer.from(model_entity.MODEL_DESC).toString("utf-8"),
          modelVersion: model_entity.MODEL_VERSION,
          rootModelId: model_entity.ROOT_MODEL_ID,
          epic: null,
        },
      }, {
        requestId: task.id,
        modelId: variables.model,
        taskId: task.id,
      });

      tslgLogger.info(`Ответ Kafka на createNewStrategy`, 'ОтветKafka', null, {
        modelId: variables.model,
        taskId: task.id,
        alias,
        status,
      });

      currentStep = 'complete';
      await taskService.complete(task);

      tslgLogger.info(`Сообщение Kafka отправлено для стратегии: ${alias}`, 'УспехОтправкиKafka', {
        modelId: variables.model,
        alias,
        taskId: task.id,
        processInstanceId: task.processInstanceId,
        status,
      });

      currentStep = 'auditSuccess';
      await auditClient.success('SUMD_CREATEMODEL', correlationId, initiator, {
        modelId: task.variables.get("model"),
        modelName: task.variables.get("modelName"),
        taskId: task.id,
      });

    } catch (error) {
      if (process.env.NODE_ENV !== 'production') {
        const debugMessage = `Ошибка отправки сообщения в Kafka для стратегии: ${variables.model}`;
        const debugData = {
          modelId: variables.model,
          taskId: task.id,
          error: error.message
        };
        tslgLogger.debug(debugMessage, 'Отладка', debugData);
      }
      await auditClient.failure('SUMD_CREATEMODEL', correlationId, error, initiator, {
        modelId: task.variables.get("model"),
        modelName: task.variables.get("modelName"),
        taskId: task.id,
        error: error.message
      });
      tslgLogger.error(`Ошибка отправки сообщения в Kafka для стратегии: ${variables.model}`, 'ОшибкаОтправкиKafka', error, {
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
  };

  createNewModel = async ({ task, taskService }) => {
    const variables = task.variables.getAll();
    const initiator = AuditInitiatorHelper.buildFromTaskVariables(variables, {
      channel: 'service',
      method: 'createNewModel',
    });
    let correlationId;
    let currentStep = 'init';

    tslgLogger.info(`Создание новой модели через Kafka`, 'СозданиеМоделиKafka', {
      modelId: variables.model,
      taskId: task.id,
      processInstanceId: task.processInstanceId,
      taskDefinitionKey: task.taskDefinitionKey,
      retries: task.retries,
      lockExpirationTime: task.lockExpirationTime,
      initiatorSub: initiator.sub,
      initiatorRealm: initiator.realm,
    });

    try {
      currentStep = 'auditStart';
      correlationId = await auditClient.start('SUMD_CREATEMODEL', initiator, {
        modelId: task.variables.get("model"),
        modelName: task.variables.get("modelName"),
        taskId: task.id
      });
      currentStep = 'modelGet';
      const model_entity = await this.db.integration
          .modelGet(variables.model)
          .then((d) => d.rows[0]);

      if (!model_entity) {
        const notFoundError = new Error(`Model not found in DB: ${variables.model}`);
        notFoundError.code = 'MODEL_NOT_FOUND';
        throw notFoundError;
      }

      const alias = `model${model_entity.ROOT_MODEL_ID}-v${model_entity.MODEL_VERSION}`;

      tslgLogger.info(`Отправка сообщения в Kafka для модели ${alias}`, 'ОтправкаKafkaМодель', {
        modelId: variables.model,
        taskId: task.id,
        processInstanceId: task.processInstanceId,
        alias,
        command: "createNewModel"
      });

      currentStep = 'kafkaMessage';
      const status = await this.integration.kafka.message({
        command: "createNewModel",
        modelAlias: alias,
        service: {
          modelName: Buffer.from(model_entity.MODEL_NAME).toString("utf-8"),
          usingMode: Buffer.from(variables.using_mode).toString("utf-8"),
          modelDesc: Buffer.from(model_entity.MODEL_DESC).toString("utf-8"),
          imagePimNexusAddr: Buffer.from(variables.imagePimNexusAddr).toString("utf-8"),
          containerCfgPimNexusAddr: Buffer.from(variables.containerCfgPimNexusAddr).toString("utf-8"),
          modelVersion: model_entity.MODEL_VERSION,
          rootModelId: model_entity.ROOT_MODEL_ID,
          epic: null,
        },
      }, {
        requestId: task.id,
        modelId: variables.model,
        taskId: task.id,
      });

      tslgLogger.info(`Ответ Kafka на createNewModel`, 'ОтветKafkaМодель', null, {
        modelId: variables.model,
        taskId: task.id,
        alias,
        status,
      });

      currentStep = 'complete';
      await taskService.complete(task);

      tslgLogger.info(`Сообщение Kafka отправлено для модели: ${alias}`, 'УспехОтправкиKafkaМодель', {
        modelId: variables.model,
        alias,
        taskId: task.id,
        processInstanceId: task.processInstanceId,
        status,
      });
      currentStep = 'auditSuccess';
      await auditClient.success('SUMD_CREATEMODEL', correlationId, initiator, {
        modelId: task.variables.get("model"),
        modelName: task.variables.get("modelName"),
        taskId: task.id
      });

    } catch (error) {
      if (process.env.NODE_ENV !== 'production') {
        const debugMessage = `Ошибка отправки сообщения в Kafka для модели: ${variables.model}`;
        const debugData = {
          modelId: variables.model,
          taskId: task.id,
          error: error.message
        };
        tslgLogger.debug(debugMessage, 'Отладка', debugData);
      }
      await auditClient.failure('SUMD_CREATEMODEL', correlationId, error, initiator, {
        modelId: task.variables.get("model"),
        modelName: task.variables.get("modelName"),
        taskId: task.id,
        error: error.message
      });
      tslgLogger.error(`Ошибка отправки сообщения в Kafka для модели: ${variables.model}`, 'ОшибкаОтправкиKafkaМодель', error, {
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
  };

  archiveModel = async ({ task, taskService }) => {
    const variables = task.variables.getAll();
    const initiator = AuditInitiatorHelper.buildFromTaskVariables(variables, {
      channel: 'service',
      method: 'archiveModel',
    });
    let correlationId;
    let currentStep = 'init';

    tslgLogger.info(`Архивация модели через Kafka`, 'АрхивацияМоделиKafka', {
      modelId: variables.model,
      taskId: task.id,
      processInstanceId: task.processInstanceId,
      taskDefinitionKey: task.taskDefinitionKey,
      retries: task.retries,
      lockExpirationTime: task.lockExpirationTime,
      initiatorSub: initiator.sub,
      initiatorRealm: initiator.realm,
    });

    try {
      currentStep = 'auditStart';
      correlationId = await auditClient.start('SUMD_REMOVEMODEL', initiator, {
        modelId: task.variables.get("model"),
        modelName: task.variables.get("modelName"),
        taskId: task.id
      });
      currentStep = 'modelGet';
      const model_entity = await this.db.integration
          .modelGet(variables.model)
          .then((d) => d.rows[0]);

      if (!model_entity) {
        const notFoundError = new Error(`Model not found in DB: ${variables.model}`);
        notFoundError.code = 'MODEL_NOT_FOUND';
        throw notFoundError;
      }

      const alias = `model${model_entity.ROOT_MODEL_ID}-v${model_entity.MODEL_VERSION}`;

      currentStep = 'cancel';
      await this.db.card.cancel({ model: variables.model });

      tslgLogger.info(`Модель отмечена как отмененная в БД: ${alias}`, 'ОтменаМоделиБД', {
        modelId: variables.model,
        taskId: task.id,
        alias
      });

      // console.sys(`Send msg to Kafka for model ${alias}`);

      // const status = await this.integration
      //     .kafka
      //     .message({
      //         command: "archiveModel",
      //         modelAlias: alias,
      //     })

      currentStep = 'complete';
      await taskService.complete(task);

      currentStep = 'auditSuccess';
      await auditClient.success('SUMD_REMOVEMODEL', correlationId, initiator, {
        modelId: task.variables.get("model"),
        modelName: task.variables.get("modelName"),
        taskId: task.id
      });

      tslgLogger.info(`Модель архивирована: ${alias}`, 'УспехАрхивацииМодели', {
        modelId: variables.model,
        alias,
        taskId: task.id,
        processInstanceId: task.processInstanceId,
      });

    } catch (error) {
      await auditClient.failure('SUMD_REMOVEMODEL', correlationId, error, initiator, {
        modelId: task.variables.get("model"),
        modelName: task.variables.get("modelName"),
        taskId: task.id,
        error: error.message
      });

      tslgLogger.error(`Ошибка архивации модели`, 'ОшибкаАрхивацииМодели', error, {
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
  };
}

module.exports = Kafka;
