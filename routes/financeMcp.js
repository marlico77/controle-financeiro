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
        if (method === 'tools/list') return reply({ result: { tools: [{ name: 'consultar_mensalidades_2026', description: 'Consulta o total pago e os meses pagos e pendentes de mensalidade de 2026. Exige nome de usuário e CPF cadastrados.', inputSchema: { type: 'object', additionalProperties: false, required: ['usuario', 'cpf'], properties: { usuario: { type: 'string', minLength: 2, maxLength: 255 }, cpf: { type: 'string', minLength: 11, maxLength: 20 } } } }] } });
        if (method !== 'tools/call') return reply({ error: { code: -32601, message: 'Method not found' } }, 400);
        const { name, arguments: args = {} } = params || {};
        if (name !== 'consultar_mensalidades_2026') return reply({ error: { code: -32602, message: 'Tool not found' } }, 400);
        const cpf = digits(args.cpf), username = String(args.usuario || '').trim();
        if (cpf.length !== 11 || username.length < 2 || username.length > 255) return reply({ result: { isError: true, content: [{ type: 'text', text: 'Não foi possível validar os dados. Confira nome de usuário e CPF.' }] } });
        try {
            const personResult = await db.query("SELECT p.id, p.name FROM users u JOIN people p ON p.id = u.person_id WHERE LOWER(BTRIM(u.username)) = LOWER(BTRIM($1)) AND regexp_replace(COALESCE(p.cpf, ''), '\\D', '', 'g') = $2 AND u.account_status = 'active'", [username, cpf]);
            const person = personResult.rows[0];
            if (!person || personResult.rows.length !== 1) return reply({ result: { isError: true, content: [{ type: 'text', text: 'Não foi possível validar os dados. Confira nome de usuário e CPF cadastrados.' }] } });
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
