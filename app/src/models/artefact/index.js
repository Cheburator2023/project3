const sql = require("./sql");
const artefactReduce = require("./helpers/artefactReduce");
const dbVar = require("./helpers/dbVar");
const artefactFilter = require("./helpers/artefactFilter");
const { mergeHistoryData, isArtefactSynced, getSumrmArtefactId } = require("./helpers/historyMerger");
const { SYNC_CONFIG } = require("../../common/sumrmConfig");
const {
  DEVELOPING_REPORT_ID,
  isFilledFile,
  legacyReportToCopy,
  reportRowValue,
} = require("./helpers/copyDevelopingReport");

class Artefact {
  constructor(db, integration = null) {
    this.db = db;
    this.integration = integration;
  }

  list = () =>
    this.db.execute({ sql: sql.list, args: {} }).then((data) => data.rows);

  all = () =>
    this.db
      .execute({ sql: sql.all, args: {} })
      .then((data) => data.rows)
      .then(artefactReduce);

  specific = (args) =>
    this.db
      .execute({
        sql: sql.specific,
        args,
      })
      .then((data) => data.rows);

  type = () =>
    this.db.execute({ sql: sql.type, args: {} }).then((data) => data.rows);

  departament = () =>
    this.db
      .execute({ sql: sql.departament, args: {} })
      .then((data) => data.rows)
      .then(artefactReduce)
      .then((d) => d[0]);

  classificators = () =>
    this.db
      .execute({ sql: sql.classes, args: {} })
      .then((data) => data.rows)
      .then(artefactReduce);

  artefactById = ({ artefactId }) =>
    this.db
      .execute({ sql: sql.artefactById, args: { artefactId } })
      .then((data) => {
        return data.rows;
      })
      .then((data) => artefactReduce(data)[0]);

  artefactRealizationById = ({ artefactId, modelId }) =>
    this.db
      .execute({
        sql: sql.artefactRealizationById,
        args: { artefactId, modelId },
      })
      .then(({ rows }) => rows[0]);

  update = (args) => this.db.execute({ sql: sql.update, args });

  add = async ({ MODEL_ID, ARTEFACTS }) => {
    const rows = ARTEFACTS.map(dbVar(MODEL_ID)).filter(artefactFilter);
    if (rows.length === 0) return true;

    const result = await this.db.executeMany({
      sql: sql.new,
      args: rows,
    });
    try {
      await this.copyLegacyDevelopingReport(MODEL_ID, rows);
    } catch (error) {
      console.sys(
        "SUM",
        "[ERROR] Не удалось скопировать файл в отчет по разработке",
        error?.message
      );
    }
    return result;
  };

  copyLegacyDevelopingReport = async (MODEL_ID, artefacts) => {
    const source = legacyReportToCopy(artefacts);
    if (!source) return;

    const { rows: openReports = [] } = await this.db.execute({
      sql: sql.artefactRealizationById,
      args: { artefactId: DEVELOPING_REPORT_ID, modelId: MODEL_ID },
    });
    if (openReports.some((row) => isFilledFile(reportRowValue(row)))) return;

    if (openReports.length > 0) {
      await this.update({
        MODEL_ID,
        ARTEFACT_IDS: [DEVELOPING_REPORT_ID],
      });
    }

    await this.db.executeMany({
      sql: sql.new,
      args: [
        dbVar(MODEL_ID)({
          ARTEFACT_ID: DEVELOPING_REPORT_ID,
          ARTEFACT_VALUE_ID: source.ARTEFACT_VALUE_ID,
          ARTEFACT_STRING_VALUE: source.ARTEFACT_STRING_VALUE,
          ARTEFACT_ORIGINAL_VALUE: source.ARTEFACT_ORIGINAL_VALUE,
          CREATOR: source.CREATOR,
        }),
      ],
    });
  };

  addNullable = ({ MODEL_ID, ARTEFACTS }, connection = null) => {
    const execFn = connection ? this.db.executeManyWithConnection : this.db.executeMany;

    return ARTEFACTS.length > 0
      ? execFn.call(this.db, {
        connection: connection,
        sql: sql.new,
        args: ARTEFACTS.map(dbVar(MODEL_ID)),
      })
      : true;
  }


  techAdd = (ARTEFACTS) =>
    ARTEFACTS.length > 0
      ? this.db
        .executeMany({
          sql: sql.techAdd,
          args: ARTEFACTS,
        })
        .then((data) => {
          console.log(data);
        })
      : true;

  copy = async ({ PARENT_MODEL_ID, MODEL_ID }) => {
    const parentArtefacts = await this.db
      .execute({
        sql: `SELECT * FROM ARTEFACT_REALIZATIONS WHERE MODEL_ID = :PARENT_MODEL_ID  AND EFFECTIVE_TO = TO_TIMESTAMP('9999-12-3123:59:59','YYYY-MM-DDHH24:MI:SS')`,
        args: { PARENT_MODEL_ID },
      })
      .then((data) => data.rows);
    return this.add({ MODEL_ID, ARTEFACTS: parentArtefacts });
  };

  copyAsTaskDefaults = async ({ PARENT_MODEL_ID, MODEL_ID, CREATOR, EXCLUDED_ARTEFACT_IDS = [], PARENT_LABEL }) => {
    const excludedArtefactIds = new Set(EXCLUDED_ARTEFACT_IDS.map(Number));
    const parentArtefacts = await this.db
      .execute({
        sql: `SELECT * FROM ARTEFACT_REALIZATIONS WHERE MODEL_ID = :PARENT_MODEL_ID  AND EFFECTIVE_TO = TO_TIMESTAMP('9999-12-3123:59:59','YYYY-MM-DDHH24:MI:SS')`,
        args: { PARENT_MODEL_ID },
      })
      .then((data) =>
        data.rows.filter(
          (artefact) => !excludedArtefactIds.has(Number(artefact.ARTEFACT_ID))
        )
      );

    const parentValuesToCopy = parentArtefacts
      .map(dbVar(MODEL_ID))
      .filter(artefactFilter)
      .map(v => ({ ...v, CREATOR: PARENT_LABEL || CREATOR }));

    const parentArtefactIds = Array.from(
      new Set(parentValuesToCopy.map((artefact) => artefact.ARTEFACT_ID))
    );

    if (!parentArtefactIds.length) {
      return parentArtefacts;
    }

    await this.db.executeMany({
      sql: `
        INSERT INTO
        ARTEFACT_REALIZATIONS
            (
                MODEL_ID,
                ARTEFACT_ID,
                ARTEFACT_VALUE_ID,
                ARTEFACT_STRING_VALUE,
                ARTEFACT_ORIGINAL_VALUE,
                CREATOR,
                EFFECTIVE_TO
            )
        VALUES
            (
                :MODEL_ID,
                :ARTEFACT_ID,
                :ARTEFACT_VALUE_ID,
                :ARTEFACT_STRING_VALUE,
                :ARTEFACT_ORIGINAL_VALUE,
                :CREATOR,
                current_timestamp(0)
            )
      `,
      args: parentValuesToCopy,
    });
    await this.addNullable({
      MODEL_ID,
      ARTEFACTS: parentArtefactIds.map((ARTEFACT_ID) => ({
        ARTEFACT_ID,
        CREATOR,
      })),
    });

    return parentArtefacts;
  };

  editArtefact = (args) =>
    this.db.execute({
      sql: sql.editArtefact,
      args: {
        ARTEFACT_ID: null,
        ARTEFACT_TECH_LABEL: null,
        ARTEFACT_LABEL: null,
        ARTEFACT_DESC: null,
        ARTEFACT_TYPE_ID: null,
        IS_MAIN_INFO_FLG: null,
        IS_CLASS_FLG: null,
        IS_EDIT_FLG: null,
        ...args,
      },
    });

  editArtefactValue = (args) =>
    this.db.executeMany({
      sql: sql.editArtefactValue,
      args,
    });

  history = async (args, user = null) => {
    const { MODEL_ID, ARTEFACT_ID } = args;
    
    // Helper method to get local history
    const getLocalHistory = () => 
      this.db
        .execute({
          sql: sql.history,
          args: { MODEL_ID, ARTEFACT_ID },
        })
        .then((d) => d.rows);
    
    // Check if this artefact should be synchronized with SumRM
    const shouldSync = SYNC_CONFIG.enabled && 
                      SYNC_CONFIG.historyEnabled && 
                      isArtefactSynced(ARTEFACT_ID) && 
                      this.integration?.sumrm;
    
    if (!shouldSync) {
      // Use existing logic for non-synced artefacts
      return getLocalHistory();
    }
    
    try {
      // Get local history
      const localHistory = await getLocalHistory();
      
      // Get SumRM history
      const sumrmArtefactId = getSumrmArtefactId(ARTEFACT_ID);
      const sumrmHistory = await this.integration.sumrm.getArtefactHistory(
        MODEL_ID, 
        sumrmArtefactId, 
        user?.token // Use user token if available
      );
      
      if (sumrmHistory === null) {
        console.sys('SUMRM', `[WARNING] Failed to fetch SumRM history for artefact ${ARTEFACT_ID}, using local data only`)
        return localHistory;
      }
      
      // Merge local and SumRM history
      const mergedHistory = mergeHistoryData(localHistory, sumrmHistory);
      
      console.sys('SUMRM', `[INFO] Merged history for artefact ${ARTEFACT_ID}: ${localHistory.length} local + ${sumrmHistory.length} SumRM = ${mergedHistory.length} total records`)
      
      return mergedHistory;
      
    } catch (error) {
      console.sys('SUMRM', `[ERROR] Failed to merge history for artefact ${ARTEFACT_ID}:`, error.message)
      // Fallback to local data only
      return getLocalHistory();
    }
  };

  possibleValues = ({ ARTEFACT_ID }) =>
    this.db
      .execute({ sql: sql.possibleValues, args: { ARTEFACT_ID } })
      .then((d) => d.rows);

  getArtefactValueIdByValue = ({ artefactId, value }) =>
    this.db
      .execute({ sql: sql.getArtefactValueIdByValue, args: { artefact_id: artefactId, value }})
      .then((d) => d.rows[0] ? d.rows[0] : null);

  getArtefactsListToClearAfterRollback = ({completedTasksList, rolledBackTasksList, modelId, deploymentId}) => 
    this.db
      .execute({ 
        sql: sql.getArtefactsListToClearAfterRollback, 
        args: {
          completed_task_ids: completedTasksList,
          rolled_task_ids: rolledBackTasksList,
          model_id: modelId,
          deployment_id: deploymentId
        }
      }).then((d) => d.rows);

  expireRealizationsByIdsAndModel = ({artefactIds, modelId}, connection = null) => {
    const execFn = connection ? this.db.executeWithConnection : this.db.execute;

    return execFn.call(this.db, {
      connection: connection,
      sql: sql.expireRealizationsByIdsAndModel,
      args: {
        artefact_ids: artefactIds,
        model_id: modelId
      }
    });
  }
}

module.exports = Artefact;
