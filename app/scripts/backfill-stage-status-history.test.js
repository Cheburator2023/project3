"use strict";

const assert = require("assert");
const helper = require("./backfill-history-helper");
const script = require("./backfill-stage-status-history");

let passed = 0;

function test(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log("ok " + name);
    });
}

function task(partial) {
  return Object.assign(
    {
      processInstanceId: "A",
      taskId: "t",
      activityInstanceId: "a",
      stage: "",
      status: "",
      startMs: 0,
      endMs: null,
      storedTime: "t0",
      topic: "",
      processKey: "model",
      versionTag: "initial",
      deploymentApproving: "",
      pimIntegration: "",
    },
    partial
  );
}

function intervals(rows, nameKey) {
  return rows.map((row) => [row[nameKey], row.effective_from, row.effective_to]);
}

async function main() {
  await test("этап «Вывод из эксплуатации»", () => {
    const built = script.buildStageRows([
      task({ stage: "Вывод из эксплуатации", startMs: 1, storedTime: "t1", activityInstanceId: "1" }),
    ]);
    assert.strictEqual(built.rows[0].stage, "Вывод модели из эксплуатации");
  });

  await test("этап «Разаработка модели»", () => {
    const built = script.buildStageRows([
      task({ stage: "Разаработка модели", startMs: 1, storedTime: "t1", activityInstanceId: "1" }),
    ]);
    assert.strictEqual(built.rows[0].stage, "Разработка модели");
  });

  await test("статус с пробелом и переводом строки между «процессе» и «внедрения»", () => {
    const source = "Разработана, в процессе \nвнедрения";
    assert.strictEqual(source.charCodeAt(source.indexOf("\n") - 1), 32);
    assert.strictEqual(source.slice(source.indexOf("\n") + 1), "внедрения");
    const rows = script.buildStatusRows([
      task({
        status: source,
        startMs: 1,
        storedTime: "t1",
        activityInstanceId: "1",
      }),
    ]);
    assert.strictEqual(rows[0].status, "Разработана, в процессе внедрения");
    assert.strictEqual(rows[0].status.indexOf("\n"), -1);
    const withoutSpace = script.buildStatusRows([
      task({
        status: "Разработана, в процессе\nвнедрения",
        startMs: 1,
        storedTime: "t1",
        activityInstanceId: "1",
      }),
    ]);
    assert.strictEqual(withoutSpace[0].status, "Разработана, в процессе\nвнедрения");
  });

  await test("статус «Разаработка модели»", () => {
    const rows = script.buildStatusRows([
      task({ status: "Разаработка модели", startMs: 1, storedTime: "t1", activityInstanceId: "1" }),
    ]);
    assert.strictEqual(rows[0].status, "В процессе разработки");
  });

  await test("сдвиг +3 часа", () => {
    assert.strictEqual(
      helper.formatShifted(helper.parseCamundaTime("2025-07-05T10:23:23.000+0000")),
      "2025-07-05 13:23:23.000"
    );
    assert.strictEqual(
      helper.formatShifted(helper.parseCamundaTime("2025-07-05T22:00:00.000Z")),
      "2025-07-06 01:00:00.000"
    );
    assert.strictEqual(
      helper.formatShifted(helper.parseCamundaTime("2025-07-05T10:23:23.000+0300")),
      "2025-07-05 10:23:23.000"
    );
  });

  await test("равный startTime: task равны, порядок восстанавливает только разный endTime", () => {
    const earlyEnd = task({ startMs: 5, endMs: 10, activityInstanceId: "1" });
    const lateEnd = task({ startMs: 5, endMs: 20, activityInstanceId: "2" });
    const same = task({ startMs: 5, endMs: 10, activityInstanceId: "3", processInstanceId: "Z" });
    const unfinished = task({ startMs: 5, endMs: null, activityInstanceId: "4" });
    assert.ok(script.compareTasks(earlyEnd, lateEnd) < 0);
    assert.strictEqual(script.compareTasks(earlyEnd, same), 0);
    assert.strictEqual(script.compareTasks(earlyEnd, unfinished), 0);
    assert.ok(script.compareTasks(task({ startMs: 1 }), task({ startMs: 2 })) < 0);
  });

  await test("интервалы статуса", () => {
    const rows = script.buildStatusRows([
      task({ status: "В процессе разработки", startMs: 1, storedTime: "2020-01-01 00:00:00.000", activityInstanceId: "1" }),
      task({ status: "В процессе разработки", startMs: 2, storedTime: "2020-01-02 00:00:00.000", activityInstanceId: "2" }),
      task({ status: "", startMs: 3, storedTime: "2020-01-03 00:00:00.000", activityInstanceId: "3" }),
      task({ status: "Внедрена в ПИМ", startMs: 4, storedTime: "2020-01-04 00:00:00.000", activityInstanceId: "4" }),
      task({ status: "В процессе разработки", startMs: 5, storedTime: "2020-01-05 00:00:00.000", activityInstanceId: "5" }),
    ]);
    assert.deepStrictEqual(intervals(rows, "status"), [
      ["В процессе разработки", "2020-01-01 00:00:00.000", "2020-01-04 00:00:00.000"],
      ["Внедрена в ПИМ", "2020-01-04 00:00:00.000", "2020-01-05 00:00:00.000"],
      ["В процессе разработки", "2020-01-05 00:00:00.000", script.OPEN_ENDED],
    ]);
  });

  await test("при равном startTime статус определяет task с более поздним endTime", () => {
    const rows = script.buildStatusRows([
      task({ status: "B", startMs: 1000, endMs: 3000, storedTime: "t", activityInstanceId: "b" }),
      task({ status: "A", startMs: 1000, endMs: 2000, storedTime: "t", activityInstanceId: "a" }),
    ]);
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].status, "B");
    assert.strictEqual(rows[0].effective_to, script.OPEN_ENDED);
  });

  await test("интервалы этапа и bpmnFinish закрывает ровно один этап", () => {
    const built = script.buildStageRows([
      task({ processInstanceId: "A", stage: "Инициализация", startMs: 1, storedTime: "t1", activityInstanceId: "1" }),
      task({ processInstanceId: "A", stage: "Инициализация", startMs: 2, storedTime: "t2", activityInstanceId: "2" }),
      task({ processInstanceId: "B", stage: "Пилотирование модели", startMs: 3, storedTime: "t3", activityInstanceId: "3" }),
      task({
        processInstanceId: "A",
        stage: "Инициализация",
        startMs: 4,
        storedTime: "t4",
        activityInstanceId: "4",
        topic: "bpmnFinish",
        taskId: "fin",
      }),
    ]);
    assert.deepStrictEqual(intervals(built.rows, "stage"), [
      ["Инициализация", "t1", "t4"],
      ["Пилотирование модели", "t3", script.OPEN_ENDED],
    ]);
    assert.strictEqual(built.warnings.length, 0);
  });

  await test("bpmnFinish не закрывает этап, которого нет среди открытых, и не открывает свой", () => {
    const built = script.buildStageRows([
      task({ stage: "S1", startMs: 1, storedTime: "t1", activityInstanceId: "1" }),
      task({ stage: "S2", startMs: 2, storedTime: "t2", activityInstanceId: "2" }),
      task({ stage: "X", startMs: 3, storedTime: "t3", activityInstanceId: "3", topic: "bpmnFinish", taskId: "fin" }),
    ]);
    assert.deepStrictEqual(built.rows.map((row) => [row.stage, row.effective_to]), [
      ["S1", script.OPEN_ENDED],
      ["S2", script.OPEN_ENDED],
    ]);
    assert.strictEqual(built.warnings.length, 1);
    assert.ok(built.warnings[0].indexOf("среди открытых") !== -1);
  });

  await test("незавершённая task задаёт текущие этап и статус", () => {
    const open = task({
      stage: "Разработка модели",
      status: "В процессе разработки",
      startMs: 1,
      endMs: null,
      storedTime: "2025-07-05 13:00:00.000",
      activityInstanceId: "open",
    });
    const stages = script.buildStageRows([open]);
    const statuses = script.buildStatusRows([open]);
    assert.deepStrictEqual(intervals(stages.rows, "stage"), [
      ["Разработка модели", "2025-07-05 13:00:00.000", script.OPEN_ENDED],
    ]);
    assert.deepStrictEqual(intervals(statuses, "status"), [
      ["В процессе разработки", "2025-07-05 13:00:00.000", script.OPEN_ENDED],
    ]);
  });

  await test("старая модель: этап и статус из маппинга, bpmnFinish закрывает этот этап", () => {
    const mapping = [
      {
        id: 30,
        task_id: "Activity_15akpwp",
        process_key: "model",
        version_tag: "initial",
        topic: "bpmnFinish",
        model_stage: "Разработка модели",
        model_status: "Внедрена в ПИМ",
        model_deployment_approving_flg: "true",
        pim_integration_flg: "",
      },
      {
        id: 31,
        task_id: "Activity_15akpwp",
        process_key: "model",
        version_tag: "initial",
        topic: "bpmnFinish",
        model_stage: "Дубль",
        model_status: "Дубль",
        model_deployment_approving_flg: "true",
        pim_integration_flg: "",
      },
    ];
    const bucket = { errors: [], warnings: [] };
    const finishTask = task({
      taskId: "Activity_15akpwp",
      processKey: "model",
      versionTag: "initial",
      topic: "bpmnFinish",
      deploymentApproving: true,
      pimIntegration: "",
      processInstanceId: "child",
    });
    const resolved = script.resolveStageStatus(finishTask, {}, mapping, bucket);
    assert.strictEqual(resolved.stage, "Разработка модели");
    assert.strictEqual(resolved.status, "Внедрена в ПИМ");
    assert.strictEqual(bucket.warnings.length, 1);
    finishTask.stage = resolved.stage;
    finishTask.status = resolved.status;
    finishTask.startMs = 4;
    finishTask.storedTime = "t4";

    const opened = task({
      processInstanceId: "child",
      stage: "Разработка модели",
      status: "В процессе разработки",
      startMs: 1,
      storedTime: "t1",
      activityInstanceId: "1",
    });
    const other = task({
      processInstanceId: "child",
      stage: "Инициализация",
      status: "В процессе разработки",
      startMs: 2,
      storedTime: "t2",
      activityInstanceId: "2",
    });
    const stages = script.buildStageRows([opened, other, finishTask]);
    assert.deepStrictEqual(intervals(stages.rows, "stage"), [
      ["Разработка модели", "t1", "t4"],
      ["Инициализация", "t2", script.OPEN_ENDED],
    ]);
    const statuses = script.buildStatusRows([opened, other, finishTask]);
    assert.deepStrictEqual(intervals(statuses, "status"), [
      ["В процессе разработки", "t1", "t4"],
      ["Внедрена в ПИМ", "t4", script.OPEN_ENDED],
    ]);

    const fresh = { errors: [], warnings: [] };
    const fromVariable = script.resolveStageStatus(
      task({ taskId: "Activity_15akpwp", topic: "bpmnFinish" }),
      { model_stage: "Пилот", model_status: "Черновик" },
      mapping,
      fresh
    );
    assert.deepStrictEqual(fromVariable, { stage: "Пилот", status: "Черновик" });
    assert.strictEqual(fresh.warnings.length, 0);
  });

  await test("удаление старых строк и INSERT без source_system", async () => {
    const calls = [];
    const plan = script.buildPlanForTasks("model-1", {
      tasks: [
        task({
          stage: "Этап'; drop",
          status: "Статус",
          startMs: 1,
          storedTime: "2020-01-01 00:00:00.000",
          activityInstanceId: "1",
        }),
      ],
      errors: [],
      warnings: [],
    });
    await script.applyPlans(
      {
        execute: async (query) => {
          calls.push(query);
        },
      },
      [plan]
    );
    assert.strictEqual(calls.length, 2);
    const deleteSql = calls[0].sql;
    const insertSql = calls[1].sql;
    assert.ok(deleteSql.indexOf("DELETE FROM model_stage_source WHERE model_id = :p_model_id_") !== -1);
    assert.ok(deleteSql.indexOf("DELETE FROM model_status_source WHERE model_id = :p_model_id_") !== -1);
    assert.strictEqual(deleteSql.indexOf("INSERT"), -1);
    assert.ok(insertSql.indexOf("INSERT INTO model_stage_source (model_id, stage, effective_from, effective_to)") !== -1);
    assert.ok(insertSql.indexOf("INSERT INTO model_status_source (model_id, status, effective_from, effective_to)") !== -1);
    assert.strictEqual(insertSql.indexOf("DELETE"), -1);
    assert.strictEqual(deleteSql.indexOf("source_system"), -1);
    assert.strictEqual(insertSql.indexOf("source_system"), -1);
    assert.strictEqual(insertSql.indexOf("Этап"), -1);
    assert.strictEqual(calls[0].args.p_model_id_, "model-1");
    assert.strictEqual(calls[1].args.p_model_id_, "model-1");
    assert.strictEqual(calls[1].args.p_stage_name_0_, "Этап'; drop");
    assert.strictEqual(Object.prototype.hasOwnProperty.call(calls[0].args, "p_source_system_"), false);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(calls[1].args, "p_source_system_"), false);
    calls.forEach((query) => {
      const keys = Object.keys(query.args);
      keys.forEach((left) => {
        keys.forEach((right) => {
          if (left !== right && right.indexOf(left) === 0) {
            throw new Error("prefix " + left + " of " + right);
          }
        });
      });
    });

    const empty = script.buildWriteStatements("model-1", [], []);
    assert.strictEqual(empty.length, 1);
    assert.ok(empty[0].sql.indexOf("DELETE FROM model_stage_source") !== -1);
    assert.ok(empty[0].sql.indexOf("DELETE FROM model_status_source") !== -1);
    assert.strictEqual(empty[0].sql.indexOf("INSERT"), -1);

    const statusOnly = script.buildWriteStatements(
      "model-1",
      [],
      [{ status: "S", effective_from: "t", effective_to: "9999-12-31 23:59:59.000" }]
    );
    assert.strictEqual(statusOnly.length, 2);
    assert.strictEqual(statusOnly[0].sql.indexOf("INSERT"), -1);
    assert.strictEqual(statusOnly[1].sql.indexOf("DELETE"), -1);
    assert.ok(statusOnly[1].sql.indexOf("INSERT INTO model_status_source") !== -1);
    assert.strictEqual(statusOnly[1].sql.indexOf("model_stage_source"), -1);
  });

  await test("процессы модели без main, definition вместо обхода по id", async () => {
    let byIdCalled = false;
    const processes = await script.loadProcessInstances(
      {
        historyProcessInstancesByModel: async (modelId) => {
          assert.strictEqual(modelId, "main-1");
          return [{ id: "main-1" }, { id: "child" }, { id: "grandchild" }];
        },
        historyProcessInstanceById: async () => {
          byIdCalled = true;
          return { id: "main-1" };
        },
      },
      "main-1"
    );
    assert.deepStrictEqual(
      processes.map((item) => item.id),
      ["child", "grandchild"]
    );
    assert.strictEqual(byIdCalled, false);

    const cache = new Map();
    const calls = [];
    const tag = await script.loadVersionTag(
      {
        definition: async (processDefinitionId) => {
          calls.push(processDefinitionId);
          return { versionTag: "initial" };
        },
      },
      cache,
      "model:5:abc"
    );
    assert.strictEqual(tag, "initial");
    await script.loadVersionTag({ definition: async () => ({ versionTag: "other" }) }, cache, "model:5:abc");
    assert.deepStrictEqual(calls, ["model:5:abc"]);
  });

  await test("сборка истории: дочерний процесс, незавершённая task, маппинг, сдвиг +3", async () => {
    const modelId = "model-1";
    let variableInstanceCalls = 0;
    const bpmn = {
      historyProcessInstanceById: async () => {
        throw new Error("historyProcessInstanceById не должен вызываться");
      },
      historyProcessInstancesByModel: async (id) => {
        assert.strictEqual(id, modelId);
        return [{ id: modelId }, { id: "child-1" }];
      },
      historyExternalTasksByInstanceId: async (processInstanceId, successLog) => {
        assert.strictEqual(processInstanceId, "child-1");
        assert.strictEqual(successLog, false);
        return [
          {
            activityInstanceId: "act-2",
            activityId: "Activity_15akpwp",
            processInstanceId: "child-1",
            topicName: "bpmnFinish",
          },
        ];
      },
      externalTasksByInstanceId: async () => [],
      historyVariableInstancesByActivity: async () => {
        throw new Error("historyVariableInstancesByActivity не должен вызываться");
      },
      definition: async (processDefinitionId) => ({ id: processDefinitionId, versionTag: "initial" }),
      connector: async ({ path }) => {
        assert.ok(path.indexOf("processInstanceId=model-1") === -1);
        assert.strictEqual(path.indexOf("activityInstanceIdIn"), -1);
        if (path.indexOf("/history/activity-instance?") === 0) {
          return [
            {
              id: "act-1",
              activityId: "step_a",
              activityType: "userTask",
              processInstanceId: "child-1",
              processDefinitionKey: "data_pilot",
              processDefinitionId: "data_pilot:1:abc",
              startTime: "2025-07-05T10:00:00.000+0000",
              endTime: null,
            },
            {
              id: "act-3",
              activityId: "step_b",
              activityType: "userTask",
              processInstanceId: "child-1",
              processDefinitionKey: "data_pilot",
              processDefinitionId: "data_pilot:1:abc",
              startTime: "2025-07-05T11:00:00.000+0000",
              endTime: null,
            },
            {
              id: "act-2",
              activityId: "Activity_15akpwp",
              activityType: "serviceTask",
              processInstanceId: "child-1",
              processDefinitionKey: "model",
              processDefinitionId: "model:2:def",
              startTime: "2025-07-05T12:00:00.000+0000",
              endTime: "2025-07-05T12:05:00.000+0000",
            },
          ];
        }
        if (path.indexOf("/history/variable-instance?") === 0) {
          variableInstanceCalls += 1;
          assert.ok(path.indexOf("processInstanceId=child-1") !== -1);
          return [
            {
              name: "model_deployment_approving_flg",
              value: "true",
              activityInstanceId: null,
              executionId: "child-1",
            },
            {
              name: "model_stage",
              value: "Не с процесса",
              activityInstanceId: null,
              executionId: "child-1",
            },
            { activityInstanceId: "act-1", name: "model_stage", value: "Пилотирование модели" },
            { activityInstanceId: "act-1", name: "model_status", value: "В процессе разработки" },
            { activityInstanceId: "act-3", name: "model_stage", value: "Инициализация" },
            { activityInstanceId: "act-3", name: "model_status", value: "В процессе разработки" },
          ];
        }
        throw new Error("unexpected path " + path);
      },
    };
    const mapping = [
      {
        id: 8,
        task_id: "Activity_15akpwp",
        process_key: "model",
        version_tag: "initial",
        topic: "bpmnFinish",
        model_stage: "Пилотирование модели",
        model_status: "Внедрена в ПИМ",
        model_deployment_approving_flg: "true",
        pim_integration_flg: "",
      },
    ];
    const loaded = await script.loadModelTasks(bpmn, modelId, mapping, new Map());
    assert.strictEqual(variableInstanceCalls, 1);
    assert.strictEqual(loaded.errors.length, 0);
    assert.deepStrictEqual(
      loaded.tasks.map((item) => item.taskId),
      ["step_a", "step_b", "Activity_15akpwp"]
    );
    assert.strictEqual(loaded.tasks[0].endMs, null);
    assert.strictEqual(loaded.tasks[0].storedTime, "2025-07-05 13:00:00.000");
    const plan = script.buildPlanForTasks(modelId, loaded);
    assert.deepStrictEqual(intervals(plan.stages, "stage"), [
      ["Пилотирование модели", "2025-07-05 13:00:00.000", "2025-07-05 15:00:00.000"],
      ["Инициализация", "2025-07-05 14:00:00.000", script.OPEN_ENDED],
    ]);
    assert.deepStrictEqual(intervals(plan.statuses, "status"), [
      ["В процессе разработки", "2025-07-05 13:00:00.000", "2025-07-05 15:00:00.000"],
      ["Внедрена в ПИМ", "2025-07-05 15:00:00.000", script.OPEN_ENDED],
    ]);
  });

  await test("database.initialize ровно один раз перед работой с БД", async () => {
    const calls = [];
    const database = {
      initialize: async () => {
        calls.push("initialize");
      },
      execute: async (query) => {
        calls.push(query.sql.indexOf("model_status_stage_to_task_map") === -1 ? "write" : "select-map");
        return { rows: [] };
      },
    };
    const code = await script.run(["--model-id", "m1", "--no-approve"], {
      database: database,
      bpmn: {
        historyProcessInstancesByModel: async () => [{ id: "m1" }],
      },
    });
    assert.strictEqual(code, 0);
    assert.deepStrictEqual(
      calls.filter((item) => item === "initialize"),
      ["initialize"]
    );
    assert.strictEqual(calls[0], "initialize");
    assert.ok(calls.indexOf("select-map") > 0);
    assert.ok(calls.indexOf("write") > calls.indexOf("select-map"));
  });

  console.log("passed " + passed);
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
