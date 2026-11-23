const getUserName = require("./helpers");
const {
  isBusinessPartner,
} = require('../../../../../utils/permissions/businessPartnerRestrictions');
const tslgLogger = require("../../../../../utils/logger");

// This array contains bpmn key ids that are linked to the model state transition schemas.
// These processes should not be removed after rollback
const BPMN_KEYS_NOT_TO_COUNT = [18, 22, 29];

// This array contains task ID tech labels that are linked to the model state transition schemas.
// These tasks should not be counted as active tasks during the rollback operation.
const TASK_IDS_NOT_TO_COUNT = [
  "cancel_model_development_ds_lead",
  "model_decommiss_confirm_ds",
  "model_decommiss_confirm_rm",
];

const MODEL_STAGES_FROM_TRANSITION_PROCESS = [
  "Отмена разработки",
  "Вывод из эксплуатации",
];

const BPMN_INTERMEDIATE_TIMER_ACTIVITY_TYPE_NAME = "intermediateTimer";

const TASK_IDS_NOT_TO_CLEAR_ARTEFACTS = [
  "psevdotask",
];

/**
 * Retrieves the first active task for a given model, excluding tasks with specific IDs.
 *
 * @param {string} MODEL_ID - The ID of the model to retrieve tasks for.
 * @param {object} context - The context containing the database and user information.
 * @returns {object|null} The first active task object or null if no active tasks are found.
 * @throws Will log an error message if an exception occurs during the retrieval process.
 */
const getActiveTask = async (MODEL_ID, context) => {
  try {
    const activeTasks = (
      await context.db.task.getByModel({ MODEL_ID }, context.user.groups)
    ).filter(({ TASK_ID }) => !TASK_IDS_NOT_TO_COUNT.includes(TASK_ID));

    if (!activeTasks.length) {
      return null;
    }

    return activeTasks[0];
  } catch (e) {
    console.error("Error on getLastActiveTask", e);
    return null;
  }
};

/**
 * Retrieves the first active task for a given model, excluding tasks with specific IDs.
 *
 * @param {string} MODEL_ID - The ID of the model to retrieve tasks for.
 * @param {object} context - The context containing the database and user information.
 * @returns {object|null} The first active task object or null if no active tasks are found.
 * @throws Will log an error message if an exception occurs during the retrieval process.
 */
const getActiveTaskAfterRollback = async (MODEL_ID, context) => {
  try {
    const activeTasks = (
      await context.bpmn.tasksByModel(MODEL_ID)
    ).filter(({ taskDefinitionKey }) => !TASK_IDS_NOT_TO_COUNT.includes(taskDefinitionKey));

    tslgLogger.debug('Active Camunda tasks after model rollback', 'ОткатМодели', {
      requestId: context.requestId,
      modelId: MODEL_ID,
      tasks: activeTasks.map(({ id, taskDefinitionKey, processInstanceId }) => ({
        id, taskDefinitionKey, processInstanceId,
      })),
    });

    if (!activeTasks.length) {
      return null;
    }

    const definition = await context.bpmn.definition(activeTasks[0].processDefinitionId);
    const bpmnProcess = await context.db.instance.getBpmnProcessByKey(definition.key);

    return {...activeTasks[0], BPMN_KEY_ID: bpmnProcess.BPMN_KEY_ID, MODEL_ID: MODEL_ID};
  } catch (e) {
    tslgLogger.error('Cannot retrieve active task after model rollback', 'ОткатМодели', e, {
      requestId: context.requestId,
      modelId: MODEL_ID,
    });
    return null;
  }
};

// TODO: refactor this function
const deleteRolledBackProcessInstances = async ({
  processInstanceId,
  modelId,
  context,
  connection,
}) => {
  try {
    const processInstance = await context.bpmn.historyProcessInstanceById(processInstanceId);
    if (!processInstance.length) throw new Error(`Process instance ${processInstanceId} not found`);
    const definition = await context.bpmn.definition(processInstance[0].processDefinitionId);
    if (!definition) throw new Error(`Definition for ${processInstance[0].processDefinitionId} not found`);
    const bpmnProcess = await context.db.instance.getBpmnProcessByKey(definition.key);
    if (!bpmnProcess) throw new Error(`BPMN process with key ${definition.key} not found`);

    // 1. Get all process instances that should be deleted after rollback
    const processInstancesIdsToDelete = (
      await context.db.instance.getInstancesByModelId(modelId)
    )
      .filter(
        ({ BPMN_KEY_ID }) =>
          BPMN_KEY_ID > bpmnProcess.BPMN_KEY_ID &&
          !BPMN_KEYS_NOT_TO_COUNT.includes(BPMN_KEY_ID)
      )
      .map(({ BPMN_INSTANCE_ID }) => BPMN_INSTANCE_ID);

    if (processInstancesIdsToDelete.length) {
      // 2. Delete process instances from database
      await context.db.instance.deleteBpmnInstance(processInstancesIdsToDelete, connection);
    }
  } catch (e) {
    throw new Error(`Error on deleteRolledBackProcessInstances, ${e.message}`);
  }
};

const removeArtefactValues = async ({
  taskRolledBackTo,
  modelId,
  deploymentId,
  context,
  connection,
}) => {
  try {
      const operationsLogQueryResult = await context.db.task.getTasksOperationsLogsByModelOrdered(modelId);

      let completedTasksList = [...TASK_IDS_NOT_TO_CLEAR_ARTEFACTS];
      let rolledBackTasksList = [];

      // Собираем список user task со статусом complete
      for (const operation of operationsLogQueryResult) {
        if (operation.OPERATION === 'complete') {
          completedTasksList.push(operation.TASK_ID);
        } else if (operation.OPERATION === 'rollback') {
          const rolledBackIndex = completedTasksList.findIndex(
            (el) => el === operation.TASK_ID
          )
          if (rolledBackIndex >= 0) {
            completedTasksList = completedTasksList.slice(0, rolledBackIndex);
          }
        }
      }

      // Получаем список всех откаченных тасок
      const rolledBackIndex = completedTasksList.findIndex(
        (el) => el === taskRolledBackTo
      );

      if (rolledBackIndex >= 0) {
        rolledBackTasksList = completedTasksList.slice(rolledBackIndex);
        completedTasksList = completedTasksList.slice(0, rolledBackIndex);
      }

      // Получаем список всех артефактов, которые должны быть недоступны по процессу
      const artefacts = await context.db.artefact.getArtefactsListToClearAfterRollback({
        completedTasksList, rolledBackTasksList, modelId, deploymentId
      });

      const artefactIds = artefacts.map((e) => e.ARTEFACT_ID);

      // Удаление текущего значения
      await context.db.artefact.expireRealizationsByIdsAndModel({artefactIds, modelId}, connection);

      // Добавляем новые записи со значением null и текущим пользователем
      await context.db.artefact.addNullable({
        MODEL_ID: modelId,
        ARTEFACTS: artefactIds.map((e) => {
          return {
            ARTEFACT_ID: e,
            CREATOR: getUserName(context.user),
          }
        })
      }, connection);

  } catch (e) {
    throw new Error(`Error on removeArtefactValues, ${e.message}`);
  }
};

const sendEmails = async (
  { MODEL_ID, ROOT_MODEL_ID, MODEL_VERSION },
  taskRolledBackTo,
  context
) => {
  const users = await context.db.user.card(MODEL_ID);

  const uniqueGroups = Array.from(new Set(users.map(({ role }) => role)));

  const keycloakUsers =
    await context.integration.keycloak.getUsersByGroupsSystem(uniqueGroups);

  const emails = Array.from(
    new Set(
      keycloakUsers
        .filter(
          ({ email, username }) =>
            email && users.some((user) => user.username === username)
        )
        .map(({ email }) => email)
    )
  );

  try {
    await context.integration.smtp.email({
      to: emails,
      subject: "Откат бизнес процесса",
      text_content: `Откат бизнес процесса на шаг ${taskRolledBackTo.activityName} для модели model${ROOT_MODEL_ID}-v${MODEL_VERSION}`,
    });
  } catch {
    console.log("Error on send emails with rollback operation");
  }
};

/**
 * Retrieves model information for a given activity by querying the database
 * using the process instance ID from the first activity element.
 *
 * @param {Array} activity - An array of activity objects, where the first element
 *                           contains the process instance ID for rollback.
 * @param {Object} context - The context object containing the database instance
 *                           for querying model information.
 * @returns {Object} The model information object corresponding to the process
 *                   instance ID.
 * @throws {Error} If the model information is not found or an error occurs during
 *                 the database query.
 */
const getModelInfo = async (activity, context) => {
  try {
    const processInstanceRollbackTo = activity[0]?.processInstanceId;

    const modelInfo = await context.db.instance.info({
      processInstanceId: processInstanceRollbackTo,
    });
    if (!modelInfo || !modelInfo[0]) {
      throw new Error("Model not found of roll back activity");
    }

    return modelInfo[0];
  } catch (e) {
    throw e;
  }
};

/**
 * Updates the model state and stage in the database based on the task variables.
 *
 * @param {Object} task - The task object containing the model ID.
 * @param {Object} context - The context object providing access to BPMN and database operations.
 * @throws {Error} Throws an error if updating the model state or stage fails.
 */
const updateModelState = async (activityInstanceId, modelId, context, connection) => {
  try {
    const vars = await context.bpmn.historyVariableInstancesByActivity([activityInstanceId]);
    if (!vars) throw new Error(`Variables for activity instance ${activityInstanceId} not found`);

    const newModelStatus = vars.find(item => item.name === 'model_status');
    const newModelStage = vars.find(item => item.name === 'model_stage');

    tslgLogger.debug('Restore model stage and status for rollback', 'ОткатМодели', {
      requestId: context.requestId,
      modelId,
      activityInstanceId,
      modelStatus: newModelStatus?.value || null,
      modelStage: newModelStage?.value || null,
    });

    await context.db.card.rollbackStageAndStatus({
      modelId: modelId,
      modelStatus: newModelStatus?.value || null,
      modelStage: newModelStage?.value || null
    }, connection);
  } catch (e) {
    throw new Error(`UpdateModelState error: ${e.message}`);
  }
};

/**
 * Checks if the model's final status is an intermediate timer activity.
 *
 * @param {string} modelId - The ID of the model to check.
 * @param {object} context - The context containing the BPMN activity method.
 * @returns {Promise<boolean>} - A promise that resolves to true if the model's
 * final activity is an intermediate timer, otherwise false.
 * @throws Will throw an error if the operation fails.
 */
const checkModelFinalStatus = async (modelId, context) => {
  try {
    const BPMN_INTERMEDIATE_TIMER_ACTIVITY_TYPE_NAME = "intermediateTimer";

    const activitiesOnMainProcess = await context.bpmn.activity(modelId, false);

    if (activitiesOnMainProcess.length === 1) {
      const isActivityFinalTimer =
        activitiesOnMainProcess[0].activityType ===
        BPMN_INTERMEDIATE_TIMER_ACTIVITY_TYPE_NAME;

      return isActivityFinalTimer;
    }

    return false;
  } catch (e) {
    console.error("Error on checkModelFinalStatus:", e.message);

    return false;
  }
};

module.exports = async (root, { activity }, context) => {
  try {
    // PRJ-COMMON-26: Бизнес-партнеру (mipm/mipm_lead) недоступен откат по бизнес-процессу
    if (isBusinessPartner(context.user)) {
      return null;
    }

    const { MODEL_ID, MODELS_IS_ACTIVE_FLG, DEPLOYMENT_ID } = await getModelInfo(
      activity,
      context
    );

    const modelStateValidationResult =
      await context.db.card.validateModelStateConsistency(MODEL_ID);

    if (modelStateValidationResult.error) {
      throw new Error(modelStateValidationResult.errorMessage);
    }

    if (MODELS_IS_ACTIVE_FLG === "0") {
      await context.bpmn.toggleModelSuspension({
        modelId: MODEL_ID,
        suspended: false,
      });

      await context.db.card.editActiveStatus({
        MODEL_ID,
        MODELS_IS_ACTIVE_FLG: 1,
      });
    }

    const activeTaskBeforeRollback = await getActiveTask(MODEL_ID, context);

    if (!activeTaskBeforeRollback) {
      const isModelOnFinalStatus = await checkModelFinalStatus(
        MODEL_ID,
        context
      );

      if (!isModelOnFinalStatus) {
        throw new Error(
          "activeTaskBeforeRollback is not defined. Cannot modify the process until this issue is resolved."
        );
      }
    }

    const targetUserTask = activity.find(item => item.activityType === 'userTask');

    if (!targetUserTask) {
      throw new Error(
        `Cannot rollback to non-user task.`
      );
    }

    const connection = await context.db.card.getConnectionWithTransaction();
    const rollbackLogData = {
      requestId: context.requestId,
      modelId: MODEL_ID,
      processInstanceId: targetUserTask.processInstanceId,
      targetActivityId: targetUserTask.activityId,
      sourceActivityId: activeTaskBeforeRollback?.taskDefinitionKey,
    };
    let modificationAttempted = false;
    let commitAttempted = false;

    try {
      tslgLogger.debug('Starting model rollback transaction', 'ОткатМодели', rollbackLogData);
      // 1. Update model stage and status
      await updateModelState(targetUserTask.id, MODEL_ID, context, connection);

      // 2. Delete rolled back process instances
      await deleteRolledBackProcessInstances({
        processInstanceId: targetUserTask.processInstanceId,
        modelId: MODEL_ID,
        context,
        connection,
      });

      // 2.5 Set artefacts from rolled back tasks to null
      await removeArtefactValues({
        taskRolledBackTo: targetUserTask.activityId,
        modelId: MODEL_ID,
        deploymentId: DEPLOYMENT_ID,
        context,
        connection,
      });

      // 3. Send email (не влияет на транзакцию — асинхронно, не блокирует)
      // await sendEmails(modelInfo, taskRolledBackTo, context);

      // 4. Add "roll back" log to tasks operations
      await context.db.task.addOperationLog({
        MODEL_ID,
        TASK_ID: targetUserTask.activityId,
        OPERATION: "rollback",
        USER_NAME: getUserName(context.user),
        TASK_ID_ROLLED_BACK_FROM:
          activeTaskBeforeRollback?.taskDefinitionKey || "",
      }, connection);

      // 5. Изменяем Camunda до COMMIT БД; вызов Camunda не входит в транзакцию PostgreSQL.
      tslgLogger.debug('Applying Camunda process modification', 'ОткатМодели', rollbackLogData);
      modificationAttempted = true;
      const modifyResult = await context.bpmn.modify(activity,0,context);

      const activeTaskAfterRollback = await getActiveTaskAfterRollback(MODEL_ID, context);

      if (!activeTaskAfterRollback) {
        throw new Error(
          `Cannot determine active task after model rollback.`
        );
      }

      commitAttempted = true;
      await context.db.card.commitTransaction(connection);
      tslgLogger.debug('Model rollback transaction committed', 'ОткатМодели', {
        ...rollbackLogData,
        activeTaskId: activeTaskAfterRollback.id,
        activeActivityId: activeTaskAfterRollback.taskDefinitionKey,
      });

      return modifyResult;
    } catch (err) {
      tslgLogger.error('Model rollback failed', 'ОткатМодели', err, rollbackLogData);
      let failure = err;
      let activeTaskAfterRollback;

      // Camunda могла применить изменение до ошибки ответа. До отправки
      // изменения и после попытки COMMIT такую компенсацию не выполняем.
      if (modificationAttempted && !commitAttempted) {
        try {
          activeTaskAfterRollback = await getActiveTaskAfterRollback(MODEL_ID, context);
        } catch (recoveryError) {
          tslgLogger.error('Cannot verify Camunda state after rollback failure', 'ОткатМодели', recoveryError, rollbackLogData);
        }
      }

      if (activeTaskAfterRollback?.taskDefinitionKey === targetUserTask.activityId) {
        try {
          await context.db.card.commitTransaction(connection);
          tslgLogger.warn('Rollback committed after confirming target task in Camunda', 'ОткатМодели', rollbackLogData);
          return true;
        } catch (commitError) {
          failure = commitError;
          tslgLogger.error('Cannot commit recovered model rollback', 'ОткатМодели', commitError, rollbackLogData);
        }
      }

      try {
        await context.db.card.rollbackTransaction(connection);
      } catch (rollbackError) {
        tslgLogger.error('Cannot roll back model database transaction', 'ОткатМодели', rollbackError, rollbackLogData);
      }

      throw failure;
    }
  } catch (e) {
    if (!(e instanceof Error)) {
      e = new Error(e);
    }

    console.error(e);
    throw e;
  }
};
