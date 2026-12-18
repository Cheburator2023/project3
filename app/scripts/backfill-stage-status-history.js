#!/usr/bin/env node
"use strict";

require("dotenv").config();

/*
 * История этапов и статусов модели по Camunda.
 *
 * Запуск (путь к src/connectors считается от этого файла, не от cwd):
 *   node scripts/backfill-stage-status-history.js --model-id id1,id2
 *   node scripts/backfill-stage-status-history.js --model-id id1,id2 --no-approve
 *
 * Без --no-approve печатает подготовленные DELETE и INSERT и ждёт подтверждения.
 * --no-approve пишет в БД без вопроса.
 *
 * Требует обвязку СУМ: ../src/connectors/bpmn и ../src/connectors/database.
 */

const querystring = require("querystring");
const helper = require("./backfill-history-helper");

const OPEN_ENDED = "9999-12-31 23:59:59.000";
const FINISH_TOPIC = "bpmnFinish";

function columnMatches(columnValue, taskValue) {
  if (helper.isBlank(columnValue)) return true;
  return helper.normalizeScalar(columnValue) === helper.normalizeScalar(taskValue);
}

function matchMappingRows(rows, task) {
  const sorted = rows.slice().sort((left, right) => (Number(left.id) || 0) - (Number(right.id) || 0));
  const matched = [];
  sorted.forEach((row) => {
    if (!columnMatches(row.task_id, task.taskId)) return;
    if (!columnMatches(row.process_key, task.processKey)) return;
    if (!columnMatches(row.version_tag, task.versionTag)) return;
    if (!columnMatches(row.topic, task.topic)) return;
    if (!columnMatches(row.model_deployment_approving_flg, task.deploymentApproving)) return;
    if (!columnMatches(row.pim_integration_flg, task.pimIntegration)) return;
    matched.push(row);
  });
  return matched;
}

// startTime задаёт порядок. При равном startTime task равны, кроме случая,
// когда разный endTime — единственный способ восстановить порядок.
function compareTasks(left, right) {
  if (left.startMs !== right.startMs) return left.startMs - right.startMs;
  if (left.endMs == null || right.endMs == null || left.endMs === right.endMs) return 0;
  return left.endMs - right.endMs;
}

function buildStatusRows(tasks) {
  const rows = [];
  let current = null;
  tasks.slice().sort(compareTasks).forEach((task) => {
    const status = helper.normalizeStatus(task.status);
    if (helper.isBlank(status)) return;
    if (!current) {
      current = {
        status: status,
        effective_from: task.storedTime,
        effective_to: OPEN_ENDED,
      };
      rows.push(current);
      return;
    }
    if (current.status === status) return;
    if (current.effective_from === task.storedTime) {
      current.status = status;
      return;
    }
    current.effective_to = task.storedTime;
    current = {
      status: status,
      effective_from: task.storedTime,
      effective_to: OPEN_ENDED,
    };
    rows.push(current);
  });
  return rows;
}

function isFinishTask(task) {
  return String(task.topic || "").trim() === FINISH_TOPIC;
}

function finishWarning(task, detail) {
  return "bpmnFinish " + task.taskId + " процесса " + task.processInstanceId + " " + detail;
}

function buildStageRows(tasks) {
  const rows = [];
  const warnings = [];
  const openRows = [];
  tasks.slice().sort(compareTasks).forEach((task) => {
    const stage = helper.normalizeStage(task.stage);
    if (isFinishTask(task)) {
      if (helper.isBlank(stage)) {
        warnings.push(finishWarning(task, "не закрыла этап: у task нет model_stage"));
        return;
      }
      const named = openRows.filter((row) => row.stage === stage);
      const sameProcess = named.filter((row) => row.processInstanceId === task.processInstanceId);
      const target = sameProcess[0] || named[0];
      if (!target) {
        warnings.push(
          finishWarning(task, "не закрыла этап «" + stage + "»: среди открытых такого этапа нет")
        );
        return;
      }
      if (named.length > 1) {
        warnings.push(
          finishWarning(
            task,
            "закрыла один этап «" + stage + "», открытых с этим именем: " + named.length
          )
        );
      }
      target.effective_to = task.storedTime;
      openRows.splice(openRows.indexOf(target), 1);
      return;
    }
    if (helper.isBlank(stage)) return;
    const already = openRows.some((row) => {
      return row.stage === stage && row.processInstanceId === task.processInstanceId;
    });
    if (already) return;
    const row = {
      stage: stage,
      effective_from: task.storedTime,
      effective_to: OPEN_ENDED,
      processInstanceId: task.processInstanceId,
    };
    rows.push(row);
    openRows.push(row);
  });
  return { rows: rows, warnings: warnings };
}

function buildDeleteStatement(modelId) {
  return {
    sql: `WITH del_stage AS (DELETE FROM model_stage_source WHERE model_id = :p_model_id_), del_status AS (DELETE FROM model_status_source WHERE model_id = :p_model_id_) SELECT 1`,
    args: { p_model_id_: modelId },
  };
}

function buildInsertStatement(modelId, stageRows, statusRows) {
  const args = { p_model_id_: modelId };
  const ctes = [];

  if (stageRows.length > 0) {
    const values = stageRows.map((row, index) => {
      const nameKey = `p_stage_name_${index}_`;
      const fromKey = `p_stage_from_${index}_`;
      const toKey = `p_stage_to_${index}_`;
      args[nameKey] = row.stage;
      args[fromKey] = row.effective_from;
      args[toKey] = row.effective_to;
      return `(:p_model_id_, :${nameKey}, CAST(:${fromKey} AS timestamp), CAST(:${toKey} AS timestamp))`;
    });
    ctes.push(
      `ins_stage AS (INSERT INTO model_stage_source (model_id, stage, effective_from, effective_to) VALUES ${values.join(", ")} RETURNING id)`
    );
  }

  if (statusRows.length > 0) {
    const values = statusRows.map((row, index) => {
      const nameKey = `p_status_name_${index}_`;
      const fromKey = `p_status_from_${index}_`;
      const toKey = `p_status_to_${index}_`;
      args[nameKey] = row.status;
      args[fromKey] = row.effective_from;
      args[toKey] = row.effective_to;
      return `(:p_model_id_, :${nameKey}, CAST(:${fromKey} AS timestamp), CAST(:${toKey} AS timestamp))`;
    });
    ctes.push(
      `ins_status AS (INSERT INTO model_status_source (model_id, status, effective_from, effective_to) VALUES ${values.join(", ")} RETURNING id)`
    );
  }

  if (ctes.length === 0) return null;
  return {
    sql: `WITH ${ctes.join(", ")} SELECT 1`,
    args: args,
  };
}

// Два вызова: в одном операторе INSERT не видит DELETE, и индекс открытой
// строки (effective_to = 9999) видит и старую, и новую.
function buildWriteStatements(modelId, stageRows, statusRows) {
  const statements = [buildDeleteStatement(modelId)];
  const insert = buildInsertStatement(modelId, stageRows, statusRows);
  if (insert) statements.push(insert);
  return statements;
}

function resolveStageStatus(task, variableBag, mappingRows, bucket) {
  const bag = variableBag || {};
  const hasStage = Object.prototype.hasOwnProperty.call(bag, "model_stage");
  const hasStatus = Object.prototype.hasOwnProperty.call(bag, "model_status");
  if (hasStage || hasStatus) {
    return {
      stage: hasStage ? helper.normalizeScalar(bag.model_stage) : "",
      status: hasStatus ? helper.normalizeScalar(bag.model_status) : "",
    };
  }
  const found = matchMappingRows(mappingRows, task);
  if (found.length === 0) {
    bucket.errors.push(
      "нет строки model_status_stage_to_task_map для task " +
        task.taskId +
        " процесса " +
        task.processKey +
        " (" +
        task.processInstanceId +
        "), version_tag=" +
        (task.versionTag || "∅") +
        ", topic=" +
        (task.topic || "∅") +
        ", model_deployment_approving_flg=" +
        (helper.normalizeScalar(task.deploymentApproving) || "∅") +
        ", pim_integration_flg=" +
        (helper.normalizeScalar(task.pimIntegration) || "∅")
    );
    return { stage: "", status: "" };
  }
  if (found.length > 1) {
    bucket.warnings.push(
      "для task " + task.taskId + " найдено строк маппинга: " + found.length + ", взята первая id=" + found[0].id
    );
  }
  return {
    stage: helper.normalizeScalar(helper.field(found[0], "model_stage")),
    status: helper.normalizeScalar(helper.field(found[0], "model_status")),
  };
}

function loadConnectors() {
  return {
    bpmn: require("../src/connectors/bpmn"),
    database: require("../src/connectors/database"),
  };
}

// historyProcessInstancesByModel уже содержит main и всех потомков. В историю идут только дочерние.
async function loadProcessInstances(bpmn, modelId) {
  const found = helper.asList(await bpmn.historyProcessInstancesByModel(modelId, "startTime", "asc"));
  return found.filter((item) => item && item.id && item.id !== modelId);
}

async function loadVersionTag(bpmn, cache, processDefinitionId) {
  if (!processDefinitionId) return "";
  if (cache.has(processDefinitionId)) return cache.get(processDefinitionId);
  const data = await bpmn.definition(processDefinitionId);
  const tag = data && data.versionTag != null ? helper.normalizeScalar(data.versionTag) : "";
  cache.set(processDefinitionId, tag);
  return tag;
}

function indexActivityStageStatus(variables) {
  const byActivity = new Map();
  variables.forEach((item) => {
    if (!item || !item.activityInstanceId) return;
    if (item.name !== "model_stage" && item.name !== "model_status") return;
    if (!byActivity.has(item.activityInstanceId)) byActivity.set(item.activityInstanceId, {});
    byActivity.get(item.activityInstanceId)[item.name] = item.value;
  });
  return byActivity;
}

// Флаги процесса и локальные model_stage/model_status читаются одним
// /history/variable-instance?processInstanceId=. Запрос activityInstanceIdIn
// не используется: на истории он не укладывается в таймаут.
async function loadProcessVariables(bpmn, processInstanceId) {
  const variables = helper.asList(
    await bpmn.connector({
      path:
        "/history/variable-instance?" +
        querystring.stringify({ processInstanceId: processInstanceId }),
    })
  );
  const flags = {
    model_deployment_approving_flg: "",
    pim_integration_flg: "",
  };
  Object.keys(flags).forEach((name) => {
    const scoped = variables.filter((item) => {
      return item && item.name === name && (item.activityInstanceId == null || item.activityInstanceId === "");
    });
    const exact = scoped.filter((item) => item.executionId === processInstanceId);
    const chosen = (exact.length ? exact : scoped)[0];
    if (chosen) flags[name] = chosen.value;
  });
  return {
    flags: flags,
    byActivity: indexActivityStageStatus(variables),
  };
}

function indexTopics(logs, runtimeTasks) {
  const byActivityInstance = new Map();
  const byProcessActivity = new Map();
  const remember = (activityInstanceId, processInstanceId, activityId, topicName) => {
    if (helper.isBlank(topicName)) return;
    if (activityInstanceId && !byActivityInstance.has(activityInstanceId)) {
      byActivityInstance.set(activityInstanceId, topicName);
    }
    if (processInstanceId && activityId) {
      const key = processInstanceId + "\0" + activityId;
      if (!byProcessActivity.has(key)) byProcessActivity.set(key, topicName);
    }
  };
  logs.forEach((item) => {
    remember(item.activityInstanceId, item.processInstanceId, item.activityId, item.topicName);
  });
  runtimeTasks.forEach((item) => {
    remember(null, item.processInstanceId, item.activityId, item.topicName);
  });
  return { byActivityInstance: byActivityInstance, byProcessActivity: byProcessActivity };
}

function topicForActivity(activity, topics) {
  if (topics.byActivityInstance.has(activity.id)) return topics.byActivityInstance.get(activity.id);
  const key = activity.processInstanceId + "\0" + activity.activityId;
  return topics.byProcessActivity.get(key) || "";
}

async function loadModelTasks(bpmn, modelId, mappingRows, versionCache) {
  const processes = await loadProcessInstances(bpmn, modelId);
  const topics = { byActivityInstance: new Map(), byProcessActivity: new Map() };
  const activities = [];
  const flagsByProcess = new Map();
  const stageStatusByActivity = new Map();

  for (let i = 0; i < processes.length; i += 1) {
    const processInstanceId = processes[i].id;
    // successLog=false: не фильтр Camunda «только успешное завершение», иначе пропадут незавершённые external task.
    const logs = helper.asList(
      await bpmn.historyExternalTasksByInstanceId(processInstanceId, false, "timestamp", "asc")
    );
    let runtime = [];
    try {
      runtime = helper.asList(await bpmn.externalTasksByInstanceId(processInstanceId));
    } catch (err) {
      runtime = [];
    }
    const indexed = indexTopics(logs, runtime);
    indexed.byActivityInstance.forEach((topic, activityInstanceId) => {
      if (!topics.byActivityInstance.has(activityInstanceId)) {
        topics.byActivityInstance.set(activityInstanceId, topic);
      }
    });
    indexed.byProcessActivity.forEach((topic, key) => {
      if (!topics.byProcessActivity.has(key)) topics.byProcessActivity.set(key, topic);
    });

    const processActivities = helper.asList(
      await bpmn.connector({
        path:
          "/history/activity-instance?" +
          querystring.stringify({
            processInstanceId: processInstanceId,
            sortBy: "startTime",
            sortOrder: "asc",
          }),
      })
    );
    processActivities.forEach((activity) => activities.push(activity));
    const snapshot = await loadProcessVariables(bpmn, processInstanceId);
    flagsByProcess.set(processInstanceId, snapshot.flags);
    snapshot.byActivity.forEach((bag, activityInstanceId) => {
      if (!stageStatusByActivity.has(activityInstanceId)) {
        stageStatusByActivity.set(activityInstanceId, bag);
      }
    });
  }

  const relevant = [];
  const seenActivity = new Set();
  const missingStart = [];
  activities.forEach((activity) => {
    if (!activity || !activity.id || seenActivity.has(activity.id)) return;
    const topic = String(topicForActivity(activity, topics) || "").trim();
    const userTask = activity.activityType === "userTask";
    if (!userTask && helper.isBlank(topic)) return;
    if (helper.isBlank(activity.startTime)) {
      missingStart.push(activity.activityId || activity.id);
      return;
    }
    seenActivity.add(activity.id);
    relevant.push({
      activityInstanceId: activity.id,
      taskId: activity.activityId || "",
      processInstanceId: activity.processInstanceId,
      processKey: activity.processDefinitionKey || "",
      processDefinitionId: activity.processDefinitionId || "",
      topic: topic,
      startTime: activity.startTime,
      endTime: activity.endTime,
    });
  });

  const bucket = { errors: [], warnings: [] };
  const tasks = [];
  for (let i = 0; i < relevant.length; i += 1) {
    const item = relevant[i];
    let startMs;
    try {
      startMs = helper.parseCamundaTime(item.startTime);
    } catch (err) {
      bucket.errors.push(err.message + " (task " + item.taskId + ")");
      continue;
    }
    let endMs = null;
    if (!helper.isBlank(item.endTime)) {
      try {
        endMs = helper.parseCamundaTime(item.endTime);
      } catch (err) {
        bucket.warnings.push(err.message + " (endTime task " + item.taskId + ")");
      }
    }
    const flags = flagsByProcess.get(item.processInstanceId) || {};
    const task = {
      activityInstanceId: item.activityInstanceId,
      taskId: item.taskId,
      processInstanceId: item.processInstanceId,
      processKey: item.processKey,
      versionTag: await loadVersionTag(bpmn, versionCache, item.processDefinitionId),
      topic: item.topic,
      deploymentApproving: flags.model_deployment_approving_flg,
      pimIntegration: flags.pim_integration_flg,
      startMs: startMs,
      endMs: endMs,
      storedTime: helper.formatShifted(startMs),
    };
    const resolved = resolveStageStatus(
      task,
      stageStatusByActivity.get(item.activityInstanceId),
      mappingRows,
      bucket
    );
    task.stage = resolved.stage;
    task.status = resolved.status;
    tasks.push(task);
  }
  if (missingStart.length > 0) {
    bucket.warnings.push("пропущены task без startTime: " + missingStart.join(", "));
  }
  return { tasks: tasks, errors: bucket.errors, warnings: bucket.warnings };
}

function buildPlanForTasks(modelId, loaded) {
  const stageBuilt = buildStageRows(loaded.tasks);
  const statusRows = buildStatusRows(loaded.tasks);
  const warnings = loaded.warnings.concat(stageBuilt.warnings);
  if (loaded.tasks.length === 0) {
    warnings.push("по модели не найдено user task и external task; существующая история будет удалена");
  }
  return {
    modelId: modelId,
    loadError: null,
    taskCount: loaded.tasks.length,
    errors: loaded.errors,
    warnings: warnings,
    stages: stageBuilt.rows,
    statuses: statusRows,
  };
}

async function loadMapping(database) {
  const result = await database.execute({
    sql: `SELECT id, task_id, process_key, version_tag, model_stage, model_status, activity_type, topic, model_deployment_approving_flg, pim_integration_flg FROM model_status_stage_to_task_map ORDER BY id`,
    args: {},
  });
  return helper.rowsFromExecute(result).map((row) => {
    return {
      id: helper.field(row, "id"),
      task_id: helper.field(row, "task_id"),
      process_key: helper.field(row, "process_key"),
      version_tag: helper.field(row, "version_tag"),
      model_stage: helper.field(row, "model_stage"),
      model_status: helper.field(row, "model_status"),
      activity_type: helper.field(row, "activity_type"),
      topic: helper.field(row, "topic"),
      model_deployment_approving_flg: helper.field(row, "model_deployment_approving_flg"),
      pim_integration_flg: helper.field(row, "pim_integration_flg"),
    };
  });
}

async function applyPlans(database, plans) {
  for (let i = 0; i < plans.length; i += 1) {
    const plan = plans[i];
    if (plan.loadError) continue;
    const statements = buildWriteStatements(plan.modelId, plan.stages, plan.statuses);
    for (let j = 0; j < statements.length; j += 1) {
      await database.execute({ sql: statements[j].sql, args: statements[j].args });
    }
    console.log(
      "Записана модель " + plan.modelId + ": этапы " + plan.stages.length + ", статусы " + plan.statuses.length
    );
  }
}

async function run(argv, connectors) {
  const parsed = helper.parseArgs(argv);
  if (parsed.help) {
    helper.printUsage();
    return 0;
  }
  if (parsed.duplicates.length > 0) {
    console.log("Повторы model_id пропущены: " + parsed.duplicates.join(", "));
  }
  await connectors.database.initialize();
  const mappingRows = await loadMapping(connectors.database);
  const versionCache = new Map();
  const plans = [];
  for (let i = 0; i < parsed.modelIds.length; i += 1) {
    const modelId = parsed.modelIds[i];
    try {
      const loaded = await loadModelTasks(connectors.bpmn, modelId, mappingRows, versionCache);
      plans.push(buildPlanForTasks(modelId, loaded));
    } catch (err) {
      plans.push({
        modelId: modelId,
        loadError: err && err.message ? err.message : String(err),
        taskCount: 0,
        errors: [],
        warnings: [],
        stages: [],
        statuses: [],
      });
    }
  }

  helper.printPlan(plans);
  const writable = plans.filter((plan) => !plan.loadError);
  const failed = plans.filter((plan) => plan.loadError);
  if (writable.length === 0) {
    console.error("Нет моделей, для которых можно записать историю.");
    return 1;
  }
  if (!parsed.noApprove) {
    if (!process.stdin.isTTY) {
      console.error("Нет интерактивного ввода. Для записи без подтверждения передайте --no-approve.");
      return 1;
    }
    const accepted = await helper.confirmWrite();
    if (!accepted) {
      console.log("Отменено. Запись в БД не выполнялась.");
      return 0;
    }
  }
  await applyPlans(connectors.database, writable);
  const mappingErrors = writable.reduce((sum, plan) => sum + plan.errors.length, 0);
  if (mappingErrors > 0) {
    console.error("Ошибок сопоставления (история по таким task не построена): " + mappingErrors);
  }
  if (failed.length > 0) {
    console.error("Не загружены модели: " + failed.map((plan) => plan.modelId).join(", "));
    return 1;
  }
  return 0;
}

function main() {
  return run(process.argv.slice(2), loadConnectors());
}

if (require.main === module) {
  main()
    .then((code) => {
      process.exit(code || 0);
    })
    .catch((err) => {
      console.error(err && err.stack ? err.stack : err);
      process.exit(1);
    });
}

module.exports = {
  OPEN_ENDED: OPEN_ENDED,
  FINISH_TOPIC: FINISH_TOPIC,
  compareTasks: compareTasks,
  matchMappingRows: matchMappingRows,
  resolveStageStatus: resolveStageStatus,
  buildStatusRows: buildStatusRows,
  buildStageRows: buildStageRows,
  buildWriteStatements: buildWriteStatements,
  buildPlanForTasks: buildPlanForTasks,
  loadProcessInstances: loadProcessInstances,
  loadVersionTag: loadVersionTag,
  loadModelTasks: loadModelTasks,
  applyPlans: applyPlans,
  run: run,
};
