const cutoff = Date.now() - 20 * 60 * 1000;
const seen = new Set();
return $input.all().flatMap(item => {
  const row = item.json;
  const chatId = String(row.chatId || '');
  if (!/^\d{10,15}@s\.whatsapp\.net$/.test(chatId) || seen.has(chatId)) return [];
  if (!Number.isFinite(Date.parse(row.updatedAt || '')) || Date.parse(row.updatedAt) > cutoff) return [];
  let state;
  try { state = JSON.parse(row.etapa || '{}'); } catch { return []; }
  if (state.v !== 2 || !state.lastActivityId) return [];
  seen.add(chatId);
  return [{ json: {
    chatId,
    resposta: 'Atendimento encerrado por inatividade. Envie qualquer mensagem para começar novamente.'
  } }];
});
