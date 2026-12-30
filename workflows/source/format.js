const call = $input.first().json;
const prior = $('Code in JavaScript1').first().json;
const state = JSON.parse(prior.etapa);
const data = call.result?.structuredContent;
const code = data?.code;
const nl = String.fromCharCode(10);
const out = (response, next = state, name = prior.usuario) => [{ json: {
  chatId: prior.chatId, acao: 'salvar', resposta: response,
  etapa: JSON.stringify({ ...next, v: 2 }), usuario: name
} }];
const auth = { ...state, step: 'menu', authenticated: true, cpf: prior.cpf, cpfTries: 0 };
const months = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const money = cents => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);
const toCents = value => {
  const amount = Number(String(value ?? '0').replace(',', '.'));
  return Number.isFinite(amount) ? Math.round(amount * 100) : 0;
};
const safeName = value => String(value || 'Evento').replace(/[\r\n\t`*_~]/g, ' ').trim().slice(0, 120);
const emojiNumber = value => value === 10 ? '🔟' : String(value).split('').map(digit => `${digit}️⃣`).join('');
const eventList = (events, next = auth) => {
  const lines = events.length ? events.map((event, index) => {
    const date = /^\d{4}-\d{2}-\d{2}/.exec(String(event.date || ''))?.[0];
    const formattedDate = date ? ` • ${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}` : '';
    return `${emojiNumber(index + 1)} ${safeName(event.name)}${formattedDate}`;
  }) : ['Você não está inscrito em eventos.'];
  return out(['📅 *Eventos inscritos*', '', ...lines, '',
    ...(events.length ? ['Digite o número do evento para consultar os pagamentos.'] : []),
    '0️⃣ Menu inicial', 'Para encerrar, digite *sair*.'].join(nl),
    { ...next, step: 'events_list', option: 'events', eventCount: events.length });
};

if (call.error || !call.result) {
  const nextStep = state.step === 'validate_user' ? 'username'
    : state.step === 'validate_cpf' ? 'cpf'
    : state.step === 'event_detail_query' ? 'events_list' : 'menu';
  return out('A consulta está indisponível. Tente novamente mais tarde ou digite *sair* para encerrar.', { ...state, step: nextStep });
}
if (state.step === 'validate_user') {
  if (data?.valid) return out('Informe seu CPF cadastrado (com ou sem pontuação). Para encerrar, digite 3️⃣',
    { ...state, step: 'cpf', userTries: 0 });
  const tries = (state.userTries || 0) + 1;
  return out(tries >= 3
    ? 'Usuário não encontrado após três tentativas. Digite 3️⃣ para encerrar ou procure o administrador.'
    : 'Usuário não encontrado. Informe o nome de usuário novamente.',
  { ...state, step: 'username', userTries: tries }, '');
}
if (call.result.isError || !data) {
  if (state.step === 'validate_cpf') {
    const tries = code === 'cpf_not_registered' ? 3 : (state.cpfTries || 0) + 1;
    const response = code === 'cpf_not_registered' ? 'Este usuário não tem CPF cadastrado. Procure o administrador ou digite 3️⃣ para encerrar.'
      : tries >= 3 ? 'CPF incorreto após três tentativas. Digite 3️⃣ para encerrar ou procure o administrador.'
      : 'CPF não corresponde ao cadastro. Informe novamente.';
    return out(response, { ...state, step: 'cpf', cpfTries: tries });
  }
  return out('Não consegui consultar agora. Digite *menu* para voltar ao início ou *sair* para encerrar.',
    { ...state, step: 'menu' });
}

if (state.option === 'events') {
  const events = Array.isArray(data.events) ? data.events : [];
  if (state.step === 'event_detail_query') {
    const event = events[state.eventIndex];
    if (!event) return eventList(events, auth);
    const payments = Array.isArray(event.payments) ? event.payments : [];
    const paid = payments.filter(payment => payment.status === 'approved');
    const totalPaid = paid.reduce((sum, payment) => sum + toCents(payment.amount), 0);
    const title = `📅 *${safeName(event.name)}*`;
    const lines = [title, ''];
    if (event.installment) {
      lines.push('*Pagamento parcelado*', '');
      if (payments.length) {
        const columns = payments.map(payment => {
          const month = months[Number(payment.month) - 1] || 'Parcela';
          const year = Number(payment.year) || '';
          const label = `${month}${year ? `/${year}` : ''}`;
          const status = payment.status === 'approved' ? 'Pago'
            : payment.status === 'pending' ? 'Pendente' : 'Não aprovado';
          return `${label.padEnd(15, ' ')} | ${status.padEnd(12, ' ')} | ${money(toCents(payment.amount))}`;
        });
        lines.push('```' + columns.join(nl) + '```');
      } else {
        lines.push('Nenhuma parcela registrada.');
      }
    } else {
      const status = paid.length ? 'Pago'
        : payments.some(payment => payment.status === 'pending') ? 'Pendente'
        : payments.length ? 'Não aprovado' : 'Sem registro';
      lines.push('*Pagamento único*', `Status: *${status}*`);
    }
    lines.push('', `💰 Total pago e aprovado: *${money(totalPaid)}*`, '',
      '1️⃣ Ver eventos inscritos', '2️⃣ Menu inicial', '3️⃣ Encerrar atendimento');
    return out(lines.join(nl), { ...auth, step: 'event_detail', option: 'events', eventCount: events.length });
  }
  return eventList(events, auth);
}

const paid = new Set(data.paid || []);
const pending = new Set(data.pending || []);
const columns = months.map(month => `${month.padEnd(9, ' ')} | ${paid.has(month) ? 'Pago' : pending.has(month) ? 'Pendente' : 'Sem registro'}`);
return out(['📅 *Mensalidades de 2026*', '', '```' + columns.join(nl) + '```', '',
  '🔄 Envie qualquer mensagem para abrir o menu novamente.'].join(nl), auth);
