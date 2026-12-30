const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const registerFinanceMcp = require('../routes/financeMcp');

test('finance MCP requires a token and reports payments for a matched active account', async () => {
    const previousToken = process.env.FINANCE_MCP_TOKEN;
    process.env.FINANCE_MCP_TOKEN = 'test-finance-mcp-token';
    const queries = [];
    const app = express();
    app.use(express.json());
    registerFinanceMcp(app, {
        db: {
            async query(sql, params) {
                queries.push({ sql, params });
                if (sql.includes('FROM users u')) {
                    // This account is an admin with its own person record.
                    return { rows: sql.includes("u.role = 'member'") ? [] : [{ id: 7, name: 'Pessoa Teste', cpf: '12345678909' }] };
                }
                return { rows: [{ month: 1, status: 'approved', amount: '80.25' }, { month: 2, status: 'pending', amount: '50.00' }] };
            }
        }
    });
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const url = `http://127.0.0.1:${server.address().port}/mcp/finance`;
    const call = (method, params, authorization) => fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(authorization ? { Authorization: authorization } : {}) },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
    });
    try {
        assert.equal((await call('tools/list')).status, 401);
        const headers = 'Bearer test-finance-mcp-token';
        const initialized = await (await call('initialize', { protocolVersion: '2024-11-05' }, headers)).json();
        assert.equal(initialized.result.serverInfo.version, '1.1.0');
        const listed = await (await call('tools/list', {}, headers)).json();
        assert.deepEqual(listed.result.tools.map(tool => tool.name), ['validar_usuario', 'consultar_mensalidades_2026', 'consultar_eventos_inscritos']);
        const answer = await (await call('tools/call', {
            name: 'consultar_mensalidades_2026',
            arguments: { usuario: 'pessoa.teste', cpf: '123.456.789-09' }
        }, headers)).json();
        assert.deepEqual(answer.result.structuredContent.paid, ['Janeiro']);
        assert.deepEqual(answer.result.structuredContent.pending, ['Fevereiro']);
        assert.equal(answer.result.structuredContent.totalPaid, '80.25');
        assert.match(answer.result.content[0].text, /R\$\s*80,25/);
        assert.equal(answer.result.structuredContent.withoutApprovedRecordCount, 10);
        assert.deepEqual(queries.map(query => query.params), [
            ['pessoa.teste'],
            [7]
        ]);
    } finally {
        server.closeAllConnections();
        server.close();
        if (previousToken === undefined) delete process.env.FINANCE_MCP_TOKEN;
        else process.env.FINANCE_MCP_TOKEN = previousToken;
    }
});

test('finance MCP lists only enrolled events and their payment installments', async () => {
    const previousToken = process.env.FINANCE_MCP_TOKEN;
    process.env.FINANCE_MCP_TOKEN = 'test-finance-mcp-token';
    const app = express();
    app.use(express.json());
    registerFinanceMcp(app, { db: { async query(sql, params) {
        if (sql.includes('FROM users u')) return { rows: [{ id: 7, name: 'Pessoa Teste', cpf: '12345678909' }] };
        assert.deepEqual(params, [7]);
        assert.match(sql, /WHERE participant.person_id = \$1/);
        return { rows: [
            { id: 3, name: 'Acampamento', date: '2026-12-10', end_date: null, payment_type: 'parcelado', month: 1, year: 2026, amount: '50.00', status: 'approved' },
            { id: 3, name: 'Acampamento', date: '2026-12-10', end_date: null, payment_type: 'parcelado', month: 2, year: 2026, amount: '50.00', status: 'pending' }
        ] };
    } } });
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    try {
        const response = await fetch(`http://127.0.0.1:${server.address().port}/mcp/finance`, {
            method: 'POST',
            headers: { Authorization: 'Bearer test-finance-mcp-token', 'Content-Type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'consultar_eventos_inscritos', arguments: { usuario: 'pessoa.teste', cpf: '123.456.789-09' } } })
        });
        const body = await response.json();
        assert.equal(body.result.structuredContent.events.length, 1);
        assert.equal(body.result.structuredContent.events[0].paidInstallments, 1);
        assert.equal(body.result.structuredContent.events[0].pendingInstallments, 1);
    } finally {
        server.closeAllConnections();
        server.close();
        if (previousToken === undefined) delete process.env.FINANCE_MCP_TOKEN;
        else process.env.FINANCE_MCP_TOKEN = previousToken;
    }
});

