const input = $('Code in JavaScript').first().json;
const row = $input.first().json;
const text = input.text.trim();
const choice = text.toLocaleLowerCase('pt-BR');
const numberText = text.replace(/[\uFE0F\u20E3]/g, '').trim();
const number = /^\d+$/.test(numberText) ? Number(numberText) : NaN;
const now = Date.now();
const fresh = row.chatId === input.chatId && now - Date.parse(row.updatedAt || '') < 20 * 60 * 1000;
let state = {};
if (fresh) {
  try { state = JSON.parse(row.etapa || '{}'); } catch {}
}
const username = fresh ? String(row.usuario || '') : '';
const output = (action, response, next = state, name = username, cpf = '') => {
  const updated = { ...next, v: 2, lastActivityId: input.messageId || input.receivedAt };
  const tool = updated.step === 'validate_user' ? 'validar_usuario'
    : updated.option === 'events' ? 'consultar_eventos_inscritos' : 'consultar_mensalidades_2026';
  return [{ json: { chatId: input.chatId, acao: action, resposta: response, etapa: JSON.stringify(updated), usuario: name, cpf, tool } }];
};
const menu = () => {
  const hour = Number(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23'
  }).format(new Date()));
  const greeting = hour >= 5 && hour < 12 ? 'Bom dia!' : hour >= 12 && hour < 18 ? 'Boa tarde!' : 'Boa noite!';
  return `${greeting}\n\nSeja bem-vindo(a) ao atendimento automatizado da Tribo de Davi.\n\nEu sou o assistente virtual Davi e estou aqui para agilizar o seu atendimento!\nComo posso ajudar você hoje? Digite o número da opção desejada:\n\n1️⃣ Mensalidades\n2️⃣ Eventos inscritos\n3️⃣ Encerrar atendimento`;
};
const initial = (keepAuth = false) => ({
  step: 'menu', option: '', userTries: 0, cpfTries: 0,
  authenticated: keepAuth && !!state.authenticated,
  ...(keepAuth && state.authenticated && state.cpf ? { cpf: state.cpf } : {})
});
const close = choice === 'sair' || choice === 'encerrar' || (state.step !== 'events_list' && number === 3);
if (close) return output('apagar', 'Atendimento encerrado. Envie qualquer mensagem para começar novamente.');
if ((state.userTries || 0) >= 3 || (state.cpfTries || 0) >= 3) {
  return output('salvar', 'Você atingiu três tentativas. Digite 3️⃣ para encerrar ou procure o administrador.', state);
}
if (!state.step) return output('salvar', menu(), initial(), '');

if (state.step === 'events_list') {
  if (number === 0 || choice === 'menu') return output('salvar', menu(), initial(true));
  if (Number.isInteger(number) && number >= 1 && number <= (state.eventCount || 0)) {
    return output('consultar', '', { ...state, step: 'event_detail_query', eventIndex: number - 1, option: 'events' }, username, state.cpf);
  }
  return output('salvar', 'Escolha o número de um evento da lista. Digite 0️⃣ para o menu inicial ou *sair* para encerrar.', state);
}
if (state.step === 'event_detail') {
  if (number === 1) return output('consultar', '', { ...state, step: 'events_query', option: 'events' }, username, state.cpf);
  if (number === 2 || choice === 'menu') return output('salvar', menu(), initial(true));
  return output('salvar', '1️⃣ Ver eventos inscritos\n2️⃣ Menu inicial\n3️⃣ Encerrar atendimento', state);
}
if (choice === 'menu') return output('salvar', menu(), initial(true));

if (state.step === 'menu') {
  const option = number === 1 || ['mensalidade', 'mensalidades'].includes(choice) ? 'dues'
    : number === 2 || ['evento', 'eventos'].includes(choice) ? 'events' : '';
  if (!option) return output('salvar', menu(), initial(true));
  if (state.authenticated && state.cpf) {
    return output('consultar', '', { ...state, option, step: option === 'events' ? 'events_query' : 'dues_query' }, username, state.cpf);
  }
  return output('salvar', 'Informe seu nome de usuário cadastrado. Para encerrar, digite 3️⃣', {
    step: 'username', option, userTries: 0, cpfTries: 0, authenticated: false
  }, '');
}
if (state.step === 'username') {
  if (text.length < 2 || text.length > 255) {
    return output('salvar', 'Informe um nome de usuário válido. Para encerrar, digite 3️⃣', state, '');
  }
  return output('consultar', '', { ...state, step: 'validate_user' }, text);
}
if (state.step === 'cpf') {
  const cpf = text.replace(/\D/g, '');
  if (cpf.length !== 11) {
    const tries = (state.cpfTries || 0) + 1;
    const response = tries >= 3
      ? 'CPF inválido após três tentativas. Digite 3️⃣ para encerrar ou procure o administrador.'
      : 'CPF inválido. Informe os 11 dígitos do CPF cadastrado.';
    return output('salvar', response, { ...state, cpfTries: tries }, username);
  }
  return output('consultar', '', { ...state, step: 'validate_cpf' }, username, cpf);
}
return output('salvar', menu(), initial(true));
