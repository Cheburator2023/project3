const getUserName = require("./helpers");
const { applyCreationDefaults } = require("../../../../../models/artefact/helpers/defaults");
const {
  DEPARTMENT_TO_STREAM_MAPPING,
} = require("../../../../../common/mapping");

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

const ALWAYS_PERSIST_ON_PARENT_CREATE = new Set([6, 7, 46, 687, 781, 918]);

const normalizeArtefactValue = (artefact) => ({
  ARTEFACT_ID: Number(artefact.ARTEFACT_ID),
  ARTEFACT_VALUE_ID: artefact.ARTEFACT_VALUE_ID
    ? String(artefact.ARTEFACT_VALUE_ID)
    : null,
  ARTEFACT_STRING_VALUE: artefact.ARTEFACT_STRING_VALUE || null,
  ARTEFACT_ORIGINAL_VALUE: artefact.ARTEFACT_ORIGINAL_VALUE || null,
});

const isSameArtefactValue = (left, right) => {
  const normalizedLeft = normalizeArtefactValue(left);
  const normalizedRight = normalizeArtefactValue(right);

  return (
    normalizedLeft.ARTEFACT_ID === normalizedRight.ARTEFACT_ID &&
    normalizedLeft.ARTEFACT_VALUE_ID === normalizedRight.ARTEFACT_VALUE_ID &&
    normalizedLeft.ARTEFACT_STRING_VALUE === normalizedRight.ARTEFACT_STRING_VALUE &&
    normalizedLeft.ARTEFACT_ORIGINAL_VALUE === normalizedRight.ARTEFACT_ORIGINAL_VALUE
  );
};

const filterInheritedArtefacts = (artefacts, parentArtefacts) => {
  if (!Array.isArray(parentArtefacts) || !parentArtefacts.length) {
    return artefacts;
  }

  return artefacts.filter((artefact) => {
    if (ALWAYS_PERSIST_ON_PARENT_CREATE.has(Number(artefact.ARTEFACT_ID))) {
      return true;
    }

    return !parentArtefacts.some((parentArtefact) =>
      isSameArtefactValue(artefact, parentArtefact)
    );
  });
};

module.exports = async (root, args, context) => {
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
  let parentArtefactDefaults = [];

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
    parentArtefactDefaults = await context.db.artefact.copyAsTaskDefaults({
      PARENT_MODEL_ID: args.PARENT_MODEL_ID,
      MODEL_ID: args.MODEL_ID,
      CREATOR: getUserName(context.user),
      EXCLUDED_ARTEFACT_IDS: [905],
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
  const artefactsWithDefaults = await applyCreationDefaults({
    db: context.db,
    modelId: dbNewModel.MODEL_ID,
    artefacts: filterInheritedArtefacts(args.ARTEFACTS, parentArtefactDefaults),
  });

  await context.db.artefact.update({
    MODEL_ID: dbNewModel.MODEL_ID,
    ARTEFACT_IDS: artefactsWithDefaults.map((a) => a.ARTEFACT_ID),
  });
  await context.db.artefact.add({ MODEL_ID: dbNewModel.MODEL_ID, ARTEFACTS: artefactsWithDefaults });
  await context.bpmn.msg(args.MODEL_ID);

  return dbNewModel;
};
