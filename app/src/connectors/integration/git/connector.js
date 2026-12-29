const {tracedFetch} = require("../../../utils/httpClient");
const tslgLogger = require('../../../utils/logger');

const gitHost = process.env.GIT_API

module.exports = ({
                      path,
                      method = 'GET',
                      body,
                      file
                  }, context = {}) => {
    const actualMethod = body ? 'POST' : method;
    const requestId = context?.requestId || 'unknown';
    const startedAt = Date.now();

    tslgLogger.log('info', `GIT request: ${actualMethod} ${gitHost}${path}`, 'Запрос', null, {
        system: 'GIT',
        path,
        method: actualMethod,
        declaredMethod: method,
        hasBody: !!body,
        hasFile: !!file,
        requestId,
        modelId: context?.modelId,
        taskId: context?.taskId,
        name: context?.name,
    });

    const headers = {}
    if (!file)
        headers['Content-Type'] = 'application/json'

    // Используем tracedFetch вместо fetch
    return tracedFetch(
        `${gitHost}${path}`,
        {
            method: actualMethod,
            headers,
            body
        }
    )
        .then(data => {
            const durationMs = Date.now() - startedAt;
            if (data.status === 200) {
                tslgLogger.log('info', `GIT response: ${data.status} ${data.statusText}`, 'Ответ', null, {
                    system: 'GIT',
                    path,
                    method: actualMethod,
                    status: data.status,
                    statusText: data.statusText,
                    requestId,
                    durationMs,
                });
                return data.json()
            }

            const error = new Error(data.statusText)
            error.status = data.status
            error.system = 'GIT'
            error.code = 'GIT_HTTP_ERROR'

            tslgLogger.log('error', `GIT error: ${data.statusText}`, 'Ошибка', error, {
                system: 'GIT',
                path,
                method: actualMethod,
                status: data.status,
                statusText: data.statusText,
                requestId,
                durationMs,
                errorCode: error.code,
                errorStatus: error.status,
                errorSystem: error.system,
            });

            throw error
        })
        .catch(error => {
            const durationMs = Date.now() - startedAt;
            tslgLogger.log('error', `GIT unexpected error: ${error.message}`, 'Ошибка', error, {
                system: 'GIT',
                path,
                method: actualMethod,
                requestId,
                durationMs,
                name: context?.name,
                errorCode: error.code,
                errorStatus: error.status,
                errorSystem: error.system,
                errorCause: error.cause ? String(error.cause) : undefined,
            });
            throw error
        })
}