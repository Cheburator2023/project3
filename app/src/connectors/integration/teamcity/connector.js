const {tracedFetch} = require("../../../utils/httpClient");
const tslgLogger = require('../../../utils/logger');

const teamcityHost = process.env.TEAMCITY_API

module.exports = ({
                      path,
                      method = 'GET',
                      body
                  }, context = {}) => {
    const actualMethod = body ? 'POST' : method;
    const requestId = context?.requestId || 'unknown';
    const startedAt = Date.now();

    tslgLogger.log('info', `Teamcity request: ${actualMethod} ${teamcityHost}${path}`, 'Запрос', null, {
        system: 'Teamcity',
        path,
        method: actualMethod,
        declaredMethod: method,
        hasBody: !!body,
        requestId,
        modelId: context?.modelId,
        taskId: context?.taskId,
        alias: context?.alias,
        stage: context?.stage,
    });

    const headers = {}
    headers['Content-Type'] = 'application/json'

    // Используем tracedFetch вместо fetch
    return tracedFetch(
        `${teamcityHost}${path}`,
        {
            method: actualMethod,
            headers,
            body
        }
    )
        .then(data => {
            const durationMs = Date.now() - startedAt;
            tslgLogger.log('info', `Teamcity response: ${data.status}`, 'Ответ', null, {
                system: 'Teamcity',
                path,
                method: actualMethod,
                status: data.status,
                statusText: data.statusText,
                requestId,
                durationMs,
            });

            if (data.status === 200) return data.json()

            const error = new Error(data.statusText)
            error.status = data.status
            error.system = 'Teamcity'
            error.code = 'TEAMCITY_HTTP_ERROR'

            tslgLogger.log('error', `Teamcity error: ${data.statusText}`, 'Ошибка', error, {
                system: 'Teamcity',
                path,
                method: actualMethod,
                status: data.status,
                statusText: data.statusText,
                requestId,
                durationMs,
                alias: context?.alias,
                errorCode: error.code,
                errorStatus: error.status,
                errorSystem: error.system,
            });

            throw error
        })
        .catch(error => {
            const durationMs = Date.now() - startedAt;
            tslgLogger.log('error', `Teamcity unexpected error: ${error.message}`, 'Ошибка', error, {
                system: 'Teamcity',
                path,
                method: actualMethod,
                requestId,
                durationMs,
                alias: context?.alias,
                errorCode: error.code,
                errorStatus: error.status,
                errorSystem: error.system,
                errorCause: error.cause ? String(error.cause) : undefined,
            });
            throw error
        })
}