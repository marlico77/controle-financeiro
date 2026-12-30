const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = __dirname;
const source = name => fs.readFileSync(path.join(root, 'source', name), 'utf8');
const decide = new Function('$input', '$', source('decision.js'));
const format = new Function('$input', '$', source('format.js'));
const findInactive = new Function('$input', source('find_inactive.js'));
const confirmInactive = new Function('$input', source('confirm_inactive.js'));
const chatId = '5511999999999@s.whatsapp.net';
let message = 0;
const current = result => ({
  chatId, etapa: result.etapa, usuario: result.usuario,
  updatedAt: new Date().toISOString()
});
const send = (text, session = {}) => {
  const input = { chatId, text, messageId: `test-${++message}`, receivedAt: new Date().toISOString() };
  return decide({ first: () => ({ json: session }) }, () => ({ first: () => ({ json: input }) }))[0].json;
};
const result = (prior, payload) => format(
  { first: () => ({ json: payload }) },
  () => ({ first: () => ({ json: prior }) })
)[0].json;
const toolResult = content => ({ result: { structuredContent: content } });

const start = send('oi');
assert.match(start.resposta, /2️⃣ Eventos inscritos/);
const selected = send('2', current(start));
assert.match(selected.resposta, /nome de usuário/);
const user = send('pessoa.teste', current(selected));
assert.equal(user.tool, 'validar_usuario');
const askCpf = result(user, toolResult({ valid: true }));
const cpf = send('123.456.789-09', current(askCpf));
assert.equal(cpf.tool, 'consultar_eventos_inscritos');

const events = [
  { name: 'Encontro', date: '2026-01-01', installment: false,
    payments: [{ status: 'approved', amount: '70.00' }] },
  { name: 'Acampamento', date: '2026-02-01', installment: true,
    payments: [
      { month: 1, year: 2026, status: 'approved', amount: '50.00' },
      { month: 2, year: 2026, status: 'pending', amount: '60.00' }
    ] },
  { name: 'Passeio', date: '2026-03-01', installment: false, payments: [] }
];
const listing = result(cpf, toolResult({ events }));
assert.match(listing.resposta, /1️⃣ Encontro/);
assert.match(listing.resposta, /2️⃣ Acampamento/);
assert.match(listing.resposta, /3️⃣ Passeio/);
assert.equal(JSON.parse(listing.etapa).step, 'events_list');

const chooseSecond = send('2', current(listing));
assert.equal(chooseSecond.tool, 'consultar_eventos_inscritos');
assert.equal(JSON.parse(chooseSecond.etapa).eventIndex, 1);
const detail = result(chooseSecond, toolResult({ events }));
assert.match(detail.resposta, /Acampamento/);
assert.match(detail.resposta, /Janeiro\/2026\s+\| Pago/);
assert.match(detail.resposta, /Fevereiro\/2026\s+\| Pendente/);
assert.match(detail.resposta, /R\$\s*50,00/);
assert.match(detail.resposta, /1️⃣ Ver eventos inscritos/);
assert.equal(JSON.parse(detail.etapa).step, 'event_detail');

const backToEvents = send('1', current(detail));
const listingAgain = result(backToEvents, toolResult({ events }));
assert.equal(JSON.parse(listingAgain.etapa).step, 'events_list');
const third = send('3', current(listingAgain));
assert.equal(third.acao, 'consultar');
const singleDetail = result(third, toolResult({ events }));
assert.match(singleDetail.resposta, /Pagamento único/);
assert.match(singleDetail.resposta, /Sem registro/);
const mainMenu = send('2', current(singleDetail));
assert.match(mainMenu.resposta, /Mensalidades/);
assert.equal(JSON.parse(mainMenu.etapa).authenticated, true);
assert.equal(send('3', current(mainMenu)).acao, 'apagar');

const stale = { ...current(listing), updatedAt: new Date(Date.now() - 21 * 60 * 1000).toISOString() };
const fresh = current(listing);
assert.equal(findInactive({ all: () => [{ json: stale }, { json: fresh }] }).length, 1);
assert.equal(confirmInactive({ all: () => [{ json: stale }] })[0].json.chatId, chatId);
assert.equal(confirmInactive({ all: () => [{ json: fresh }] }).length, 0);
assert.match(send('oi', stale).resposta, /Seja bem-vindo/);
console.log('Atendimento: eventos, navegação e inatividade verificados.');
