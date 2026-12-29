const connector = require('./connector')
const tslgLogger = require('../../../utils/logger')

class Teamcity {

    start = (body) => {
        tslgLogger.info('Teamcity start request', 'ЗапросTeamcityStart', null, {
            bodyKeys: body ? Object.keys(body) : [],
            alias: body?.alias,
            ID: body?.ID,
            stage: body?.stage,
            processInstanceId: body?.processInstanceId,
            messageName: body?.messageName,
        });
        return connector({
            path: `teamcity/model/build/start`,
            body: JSON.stringify(
                body)
        });
    }

    publish = (body) => {
        tslgLogger.info('Teamcity publish request', 'ЗапросTeamcityPublish', null, {
            bodyKeys: body ? Object.keys(body) : [],
            alias: body?.alias,
            ID: body?.ID,
            processInstanceId: body?.processInstanceId,
            messageName: body?.messageName,
        });
        return connector({
            path: `teamcity/model/publish/start`,
            body: JSON.stringify(
                body
            )
        });
    }

    validation = (body) => {
        tslgLogger.info('Teamcity validation request', 'ЗапросTeamcityValidation', null, {
            bodyKeys: body ? Object.keys(body) : [],
            alias: body?.alias,
            ID: body?.ID,
            processInstanceId: body?.processInstanceId,
        });
        return connector({
            path: `teamcity/validation/start`,
            body: JSON.stringify(body)
        });
    }
}

module.exports = Teamcity