const { AuthenticationError } = require('apollo-server-express');
const getUserName = require("./helpers");
const {
  isBusinessPartner,
} = require('../../../../../utils/permissions/businessPartnerRestrictions');
const { applyCreationDefaults } = require("../../../../../models/artefact/helpers/defaults");
const {
    DEPARTMENT_TO_STREAM_MAPPING,
} = require("../../../../../common/mapping");
const auditClient = require('../../../../../utils/audit/auditClient');
const AuditInitiatorHelper = require('../../../../../utils/audit/auditInitiatorHelper');

const getDepartmentFromStream = (stream) => {
    for (const [department, streams] of Object.entries(
        DEPARTMENT_TO_STREAM_MAPPING
    )) {
        if (streams.includes(stream)) {
            return department;
        }
    }
    return null;
};

module.exports = async (root, args, context) => {
    // Формирование информации об инициаторе для аудита
    const initiatorInfo = AuditInitiatorHelper.build(context, {
        channel: 'service',
        url: '/graphql/mutation/newCard',
        method: 'newCard',
    });
    let correlationId;

    try {
        // PRJ-COMMON-26: Бизнес-партнеру (mipm/mipm_lead/mipm_stream) недоступно создание модели
        if (isBusinessPartner(context.user)) {
            throw new AuthenticationError('Недостаточно прав для создания модели');
        }

        // Старт аудита – начало операции создания модели
        correlationId = await auditClient.start(
            'SUMD_CREATEMODEL',
            initiatorInfo,
            { modelName: args.MODEL_NAME, modelDesc: args.MODEL_DESC }
        );

        // New Camunda instance
        const camundaInstance = await context.bpmn.start();
        // Insert DB
        args.MODEL_ID = camundaInstance.id;
        args.MODEL_CREATOR = getUserName(context.user);

        // --- Ensure ARTEFACTS array + upsert assignment_contractor ---
        if (!Array.isArray(args.ARTEFACTS)) {
            args.ARTEFACTS = []
        }

        const contractorArtefact = {
            ARTEFACT_ID: 687,
            ARTEFACT_ORIGINAL_VALUE: null,
            ARTEFACT_STRING_VALUE: getUserName(context.user),
            ARTEFACT_TECH_LABEL: 'assignment_contractor',
        }

        const contractorIdx = args.ARTEFACTS.findIndex(
            (a) => Number(a?.ARTEFACT_ID) === 687 || a?.ARTEFACT_TECH_LABEL === 'assignment_contractor'
        )

        if (contractorIdx >= 0) {
            args.ARTEFACTS[contractorIdx] = { ...args.ARTEFACTS[contractorIdx], ...contractorArtefact }
        } else {
            args.ARTEFACTS.push(contractorArtefact)
        }
        // --- end upsert ---

        await context.db.card.new(args);
        // Create git
        const dbNewModel = await context.db.card.info(args);
        const MODEL_ALIAS = `model${dbNewModel.ROOT_MODEL_ID}-v${dbNewModel.MODEL_VERSION}`;

        if (args.PARENT_MODEL_ID) {
            const parentModelInfo = await context.db.card.info({
                MODEL_ID: args.PARENT_MODEL_ID,
            });

            /* Add link to prev model version */
            args.ARTEFACTS.push({
                ARTEFACT_ID: 46,
                ARTEFACT_VALUE_ID: null,
                ARTEFACT_STRING_VALUE: `${process.env.INTERFACE_URL}sum/model/${parentModelInfo.ROOT_MODEL_ID}/${parentModelInfo.MODEL_VERSION}/main`,
            });
            /* Copy artefacts from parent to new model */
            const PARENT_MODEL_ALIAS = `model${parentModelInfo.ROOT_MODEL_ID}-v${parentModelInfo.MODEL_VERSION}`;
            await context.integration.git.copy(PARENT_MODEL_ALIAS, MODEL_ALIAS);
            await context.db.artefact.copyAsTaskDefaults({
                PARENT_MODEL_ID: args.PARENT_MODEL_ID,
                MODEL_ID: args.MODEL_ID,
                CREATOR: getUserName(context.user),
                EXCLUDED_ARTEFACT_IDS: [905],
                PARENT_LABEL: `inherited:model${parentModelInfo.ROOT_MODEL_ID}-v${parentModelInfo.MODEL_VERSION}`,
            });
        } else {
            await context.integration.git.project(MODEL_ALIAS);
            await context.integration.git.repo(MODEL_ALIAS);
        }

        const stream = args.ARTEFACTS.find(
            (i) => i.ARTEFACT_ID === 7
        ).ARTEFACT_STRING_VALUE;
        const dept = getDepartmentFromStream(stream);

        await context.db.user.addLead(
            args.MODEL_ID,
            dept,
            args.MIPM,
            args.business_customer
        );
        // Insert artefacts with defaults
        const creator = getUserName(context.user);
        const artefactsWithDefaults = await applyCreationDefaults({
            db: context.db,
            modelId: dbNewModel.MODEL_ID,
            artefacts: args.ARTEFACTS.map(a => ({ ...a, CREATOR: a.CREATOR || creator })),
            parentModelId: args.PARENT_MODEL_ID,
        });

        await context.db.artefact.update({
            MODEL_ID: dbNewModel.MODEL_ID,
            ARTEFACT_IDS: artefactsWithDefaults.map((a) => a.ARTEFACT_ID),
        });
        await context.db.artefact.add({ MODEL_ID: dbNewModel.MODEL_ID, ARTEFACTS: artefactsWithDefaults });
        await context.bpmn.msg(args.MODEL_ID);

        // Успешное завершение – отправка аудита SUCCESS
        await auditClient.success(
            'SUMD_CREATEMODEL',
            correlationId,
            initiatorInfo,
            { modelId: dbNewModel.MODEL_ID, modelAlias: MODEL_ALIAS }
        );

        return dbNewModel;
    } catch (error) {
        // Ошибка – отправка аудита FAILURE
        if (correlationId) {
            await auditClient.failure(
                'SUMD_CREATEMODEL',
                correlationId,
                error,
                initiatorInfo,
                {modelName: args.MODEL_NAME, errorMessage: error.message}
            );
        }
        throw error;
    }
};
