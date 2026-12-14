const allowedGroups = ['ds_lead', 'mipm', 'ds'];
const allowedEpic12Groups = ['de_lead', 'de', 'ds_lead', 'mipm', 'ds'];
const EPIC_12_ARTEFACTS = ['model_epic_12', 'model_epic_12_date'];

/**
 * Проверяет уровень доступа к изменению данных у текущего пользователя.
 * 
 * @param {Object} user - объект текущего пользователя 
 * @returns {boolean}
 */
module.exports = ({ groups } = {}, artefactTechLabel = null) => {
  if (!Array.isArray(groups)) {
    return false;
  }

  return (artefactTechLabel && EPIC_12_ARTEFACTS.includes(artefactTechLabel))
    ? groups.some(item => allowedEpic12Groups.includes(item))
    : groups.some(item => allowedGroups.includes(item));
};