export async function request(path, body, signal) {
  const response = await fetch('/api/cloudhouse/' + path, {
    signal,
    method: body ? 'POST' : 'GET',
    headers: body ? { 'content-type': 'application/json', 'x-cloudhouse-action': '1' } : { accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const result = await response.json()
  if (!response.ok || !result?.ok) {
    const message = result?.message || '工作台未能完成请求。'
    throw Object.assign(new Error(message), { code: result?.code, hint: result?.hint })
  }
  return result
}
