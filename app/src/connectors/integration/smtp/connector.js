const {tracedFetch} = require("../../../utils/httpClient");
const tslgLogger = require('../../../utils/logger');

const smtpHost = process.env.SMTP_HOST || 'http://nodered.apps.pim.angara.cloud/'

module.exports = ({
                      path,
                      method = 'GET',
                      body
                  }, context = {}) => {
    const actualMethod = body ? 'POST' : method;
    const requestId = context?.requestId || 'unknown';
    const startedAt = Date.now();

    tslgLogger.log('info', `Email request: ${actualMethod} ${smtpHost}${path}`, 'Запрос', null, {
        system: 'SMTP',
        path,
        method: actualMethod,
        declaredMethod: method,
        hasBody: !!body,
        requestId,
        username: context?.username,
        modelId: context?.modelId,
        taskId: context?.taskId,
    });

    // Используем tracedFetch вместо fetch
    return tracedFetch(
        `${smtpHost}${path}`,
        {
            method: actualMethod,
            headers: {
                'Content-Type': 'application/json'
            },
            body
        }
    )
        .then(data => {
            const durationMs = Date.now() - startedAt;
            tslgLogger.log('info', `SMTP response: ${data.status} ${data.statusText}`, 'Ответ', null, {
                system: 'SMTP',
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
            error.system = 'SMTP'
            error.code = 'SMTP_HTTP_ERROR'

            tslgLogger.log('error', `SMTP error: ${data.statusText}`, 'Ошибка', error, {
                system: 'SMTP',
                path,
                method: actualMethod,
                status: data.status,
                statusText: data.statusText,
                requestId,
                durationMs,
                username: context?.username,
                errorCode: error.code,
                errorStatus: error.status,
                errorSystem: error.system,
            });

            throw error
        })
        .catch(error => {
            const durationMs = Date.now() - startedAt;
            tslgLogger.log('error', `SMTP unexpected error: ${error.message}`, 'Ошибка', error, {
                system: 'SMTP',
                path,
                method: actualMethod,
                requestId,
                durationMs,
                username: context?.username,
                errorCode: error.code,
                errorStatus: error.status,
                errorSystem: error.system,
                errorCause: error.cause ? String(error.cause) : undefined,
            });
            throw error
        })
}