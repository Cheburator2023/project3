const scheduler = require('node-schedule');
const rule = new scheduler.RecurrenceRule();
const tslgLogger = require('../../utils/logger');
const { runWithRootSpan, getTracingIds} = require('../../utils/tracingContext');

const sql1 = require('./sql1');
const sql2 = require('./sql2');

// your timezone
rule.tz = 'Europe/Moscow';
// Set hour
rule.hour = 00;
// Set minute
rule.minute = 00;
// Set second
rule.second = 00;
// Days of week
rule.dayOfWeek = new scheduler.Range(0, 5);

module.exports = async (db) => scheduler.scheduleJob(rule, async function () {
  await runWithRootSpan('mr_coef_calculation', async () => {
    const traceIds = getTracingIds();
    tslgLogger.info(`MR coefficient calculation started with traceId=${traceIds.traceId}, spanId=${traceIds.spanId}`, 'MrCoefScheduler');
    tslgLogger.sys('Перерасчет коэффициента MR.');
    let currentStep = 'init';

    try {
      currentStep = 'sql1';
      const result = await db.execute({
        sql: sql1,
        args: {},
      }).then(data => {
        tslgLogger.info('Шаг 1 перерасчета коэффициента MR выполнен успешно', 'ПерерасчетMR', {
          step: currentStep,
          rowsAffected: data?.rowCount || 0
        });

        const status = true;

        if (status) {
          currentStep = 'sql2';
          return db.execute({
            sql: sql2,
            args: {},
          });
        }

        throw new Error('Ошибка шага 1.');
      }).then(data => {
        tslgLogger.info('Шаг 2 перерасчета коэффициента MR выполнен успешно', 'ПерерасчетMR', {
          step: currentStep,
          rowsAffected: data?.rowCount || 0
        });
        return 'success';
      });

      tslgLogger.sys(`Перерасчет коэффициента MR завершен. Статус: ${result}.`);
    } catch (e) {
      tslgLogger.error('Ошибка перерасчета коэффициента MR', 'ОшибкаПерерасчетаMR', e, {
        step: currentStep,
        errorCode: e.code,
        errorDetail: e.detail,
        errorHint: e.hint,
        errorCause: e.cause ? String(e.cause) : undefined,
      });
    }
  });
});
