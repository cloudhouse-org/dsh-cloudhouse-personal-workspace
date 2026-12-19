export async function request(path, body, signal) {
  const response = await fetch('/api/cloudhouse/' + path, {
    signal,
    method: body ? 'POST' : 'GET',
    headers: body ? { 'content-type': 'application/json', 'x-cloudhouse-action': '1' } : { accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  // The host answers JSON for its own routes, but its session gate and body limits
  // answer plain text. Parsing blindly would surface a raw JSON syntax error.
  const text = await response.text()
  let result = null
  try {
    result = text ? JSON.parse(text) : null
  } catch {
    result = null
  }
  if (!response.ok || !result?.ok) {
    const message = result?.message
      || (response.status === 401 || response.status === 403
        ? '工作台会话已失效，请重新打开工作台后再试。'
        : `工作台返回 ${response.status}，请重试。`)
    throw Object.assign(new Error(message), { code: result?.code, hint: result?.hint })
  }
  return result
}
