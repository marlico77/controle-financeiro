const crypto = require('node:crypto');
const { moneyCents, moneyString } = require('../lib/validation');

const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const digits = value => String(value || '').replace(/\D/g, '');
const equalSecret = (a, b) => {
    const left = Buffer.from(String(a || ''));
    const right = Buffer.from(String(b || ''));
    return left.length === right.length && crypto.timingSafeEqual(left, right);
};

module.exports = function registerFinanceMcp(app, { db }) {
    const secret = process.env.FINANCE_MCP_TOKEN || '';
    app.post('/mcp/finance', async (req, res) => {
        res.set('Cache-Control', 'no-store');
        if (!secret || !equalSecret(/^Bearer\s+(.+)$/i.exec(req.get('authorization') || '')?.[1], secret)) {
            return res.status(401).json({ error: 'Não autorizado.' });
        }
        const { jsonrpc, id, method, params } = req.body || {};
        const reply = (result, status = 200) => res.status(status).json({ jsonrpc: '2.0', id: id ?? null, ...result });
        if (jsonrpc !== '2.0' || !method) return reply({ error: { code: -32600, message: 'Invalid Request' } }, 400);
        if (method === 'initialize') return reply({ result: { protocolVersion: params?.protocolVersion || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'clube-mensalidades', version: '1.1.0' } } });
        if (method === 'notifications/initialized') return res.sendStatus(204);
        if (method === 'ping') return reply({ result: {} });
        if (method === 'tools/list') return reply({ result: { tools: [
            { name: 'validar_usuario', description: 'Verifica se existe uma conta ativa com este usuário.', inputSchema: { type: 'object', additionalProperties: false, required: ['usuario'], properties: { usuario: { type: 'string', minLength: 2, maxLength: 255 } } } },
            { name: 'consultar_mensalidades_2026', description: 'Consulta os pagamentos de mensalidades em 2026 por usuário e CPF.', inputSchema: { type: 'object', additionalProperties: false, required: ['usuario', 'cpf'], properties: { usuario: { type: 'string', minLength: 2, maxLength: 255 }, cpf: { type: 'string', minLength: 11, maxLength: 20 } } } },
            { name: 'consultar_eventos_inscritos', description: 'Lista eventos em que a pessoa está inscrita e o estado dos pagamentos e parcelas.', inputSchema: { type: 'object', additionalProperties: false, required: ['usuario', 'cpf'], properties: { usuario: { type: 'string', minLength: 2, maxLength: 255 }, cpf: { type: 'string', minLength: 11, maxLength: 20 } } } }
        ] } });
        if (method !== 'tools/call') return reply({ error: { code: -32601, message: 'Method not found' } }, 400);
        const { name, arguments: args = {} } = params || {};
        if (!['validar_usuario', 'consultar_mensalidades_2026', 'consultar_eventos_inscritos'].includes(name)) return reply({ error: { code: -32602, message: 'Tool not found' } }, 400);
        const cpf = digits(args.cpf), username = String(args.usuario || '').trim();
        if (username.length < 2 || username.length > 255 || (name !== 'validar_usuario' && cpf.length !== 11)) return reply({ result: { isError: true, structuredContent: { code: 'invalid_input' }, content: [{ type: 'text', text: 'Dados inválidos.' }] } });
        try {
            const personResult = await db.query("SELECT p.id, p.name, p.cpf FROM users u JOIN people p ON p.id = u.person_id WHERE LOWER(BTRIM(u.username)) = LOWER(BTRIM($1)) AND u.account_status = 'active'", [username]);
            const person = personResult.rows[0];
            if (!person || personResult.rows.length !== 1) return reply({ result: { isError: true, structuredContent: { code: 'user_not_found' }, content: [{ type: 'text', text: 'Usuário não encontrado.' }] } });
            if (name === 'validar_usuario') return reply({ result: { structuredContent: { valid: true } } });
            if (!digits(person.cpf)) return reply({ result: { isError: true, structuredContent: { code: 'cpf_not_registered' }, content: [{ type: 'text', text: 'Esta conta não tem CPF cadastrado.' }] } });
            if (!equalSecret(digits(person.cpf), cpf)) return reply({ result: { isError: true, structuredContent: { code: 'cpf_invalid' }, content: [{ type: 'text', text: 'CPF não corresponde ao cadastro.' }] } });
            if (name === 'consultar_eventos_inscritos') {
                const eventsResult = await db.query(`SELECT e.id, e.name, e.date, e.end_date, e.payment_type,
                    ep.month, ep.year, ep.amount, ep.status
                    FROM event_participants participant
                    JOIN events e ON e.id = participant.event_id
                    LEFT JOIN event_payments ep ON ep.event_id = participant.event_id AND ep.person_id = participant.person_id
                    WHERE participant.person_id = $1
                    ORDER BY e.date DESC NULLS LAST, e.name, ep.year, ep.month`, [person.id]);
                const grouped = new Map();
                for (const row of eventsResult.rows) {
                    if (!grouped.has(row.id)) grouped.set(row.id, { id: row.id, name: row.name, date: row.date, endDate: row.end_date, paymentType: row.payment_type, payments: [] });
                    if (row.status) grouped.get(row.id).payments.push({ month: row.month, year: row.year, amount: moneyString(moneyCents(row.amount)), status: row.status });
                }
                const events = [...grouped.values()].map(event => {
                    const approved = event.payments.filter(payment => payment.status === 'approved');
                    const pending = event.payments.filter(payment => payment.status === 'pending');
                    return { ...event, paymentSummary: event.payments.length === 0 ? 'sem_pagamentos_registrados' : pending.length ? 'pendente' : 'pago', installment: event.paymentType === 'parcelado', paidInstallments: approved.length, pendingInstallments: pending.length };
                });
                return reply({ result: { content: [{ type: 'text', text: events.length ? `Eventos inscritos: ${events.length}.` : 'Não há inscrições em eventos.' }], structuredContent: { events } } });
            }
            const result = await db.query("SELECT month, status, amount FROM payments WHERE person_id = $1 AND year = 2026", [person.id]);
            const byMonth = new Map(result.rows.map(row => [Number(row.month), row]));
            const paid = [], pending = [], unrecorded = [];
            let paidCents = 0;
            for (let month = 1; month <= 12; month++) {
                const payment = byMonth.get(month);
                if (payment?.status === 'approved') {
                    paid.push(MONTHS[month - 1]);
                    paidCents += moneyCents(payment.amount);
                } else if (payment?.status === 'pending') pending.push(MONTHS[month - 1]);
                else unrecorded.push(MONTHS[month - 1]);
            }
            const totalPaid = moneyString(paidCents);
            const totalPaidFormatted = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(paidCents / 100);
            const lines = [`Resumo de mensalidades de 2026 para ${person.name}:`, `Total pago e aprovado: ${totalPaidFormatted}.`, `Pagas e aprovadas (${paid.length}): ${paid.join(', ') || 'nenhuma'}.`, `Aguardando conferência (${pending.length}): ${pending.join(', ') || 'nenhuma'}.`, `Sem pagamento aprovado registrado (${unrecorded.length}): ${unrecorded.join(', ') || 'nenhuma'}.`, 'Meses considerados: janeiro a dezembro de 2026.'];
            return reply({ result: { content: [{ type: 'text', text: lines.join('\n') }], structuredContent: { year: 2026, totalPaid, paid, pending, withoutApprovedRecord: unrecorded, paidCount: paid.length, pendingCount: pending.length, withoutApprovedRecordCount: unrecorded.length } } });
        } catch (error) {
            console.error('[MCP] Falha na consulta de mensalidades:', error.message);
            return reply({ error: { code: -32603, message: 'Falha interna na consulta.' } }, 500);
        }
    });
};

