const {tracedFetch} = require("../../../utils/httpClient");
const tslgLogger = require('../../../utils/logger');

const keycloakHost = process.env.KEYCLOAK_URL

module.exports = ({
                      path,
                      token
                  }, context = {}) => {
    const requestId = context?.requestId || 'unknown';
    const startedAt = Date.now();

    tslgLogger.log('info', `Keycloak request: GET ${keycloakHost}${path}`, 'Запрос', null, {
        system: 'Keycloak',
        path,
        requestId,
        modelId: context?.modelId,
        taskId: context?.taskId,
    });

    // Используем tracedFetch вместо fetch
    return tracedFetch(
        `${keycloakHost}${path}`,
        {
            headers:  {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json'
            }
        }
    )
        .then(data => {
            const durationMs = Date.now() - startedAt;
            tslgLogger.log('info', `Keycloak response: ${data.status} ${data.statusText}`, 'Ответ', null, {
                system: 'Keycloak',
                path,
                status: data.status,
                requestId,
                durationMs,
            });

            if (data.status === 200) return data.json()

            const error = new Error(data.statusText)
            error.status = data.status
            error.system = 'Keycloak'
            error.code = 'KEYCLOAK_HTTP_ERROR'

            tslgLogger.log('error', `Keycloak error: ${data.statusText}`, 'Ошибка', error, {
                system: 'Keycloak',
                path,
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
            tslgLogger.log('error', `Keycloak unexpected error: ${error.message}`, 'Ошибка', error, {
                system: 'Keycloak',
                path,
                requestId,
                durationMs,
                errorCode: error.code,
                errorStatus: error.status,
                errorSystem: error.system,
                errorCause: error.cause ? String(error.cause) : undefined,
            });
            throw error
        })
}