"""Compile the n8n workflow from the reviewed JavaScript source files."""

import copy
import json
import pathlib
import uuid

ROOT = pathlib.Path(__file__).resolve().parent
WORKFLOW = ROOT / 'atendimento-completo.n8n.json'
SOURCE = ROOT / 'source'

w = json.loads(WORKFLOW.read_text(encoding='utf-8'))
nodes = {node['name']: node for node in w['nodes']}

nodes['Code in JavaScript1']['parameters']['jsCode'] = (SOURCE / 'decision.js').read_text(encoding='utf-8')
nodes['Formatar consulta']['parameters']['jsCode'] = (SOURCE / 'format.js').read_text(encoding='utf-8')

def rename(old, new):
    node = nodes.pop(old)
    node['name'] = new
    nodes[new] = node
    if old in w['connections']:
        w['connections'][new] = w['connections'].pop(old)
    for connection in w['connections'].values():
        for output in connection.get('main', []):
            for target in output:
                if target['node'] == old:
                    target['node'] = new

rename('Consultar mensalidades MCP', 'Consultar financeiro MCP')
rename('Manter sessão após consulta', 'Salvar sessão após consulta')
rename('Enviar falha de consulta', 'Enviar resposta da consulta')

# The formatter always emits a response and a session update.
unused = {'Resultado da consulta', 'Limpar sessão após consulta', 'Enviar mensalidades'}
w['nodes'] = [node for node in w['nodes'] if node['name'] not in unused]
for name in unused:
    w['connections'].pop(name, None)
w['connections']['Formatar consulta']['main'] = [[{
    'node': 'Salvar sessão após consulta', 'type': 'main', 'index': 0
}]]

def make_node(name, node_type, version, x, y, parameters):
    node = {
        'id': str(uuid.uuid4()), 'name': name, 'type': node_type,
        'typeVersion': version, 'position': [x, y], 'parameters': parameters
    }
    w['nodes'].append(node)
    return node

table_id = copy.deepcopy(nodes['Get row(s)']['parameters']['dataTableId'])
get_all = {'operation': 'get', 'dataTableId': table_id, 'returnAll': True}
get_one = {
    'operation': 'get', 'dataTableId': copy.deepcopy(table_id),
    'filters': {'conditions': [{'keyName': 'chatId', 'keyValue': '={{ $json.chatId }}'}]},
    'limit': 1
}
delete = copy.deepcopy(nodes['Apagar sessão']['parameters'])
sender = copy.deepcopy(nodes['Enviar menu']['parameters'])
sender['jsonBody'] = "={{ JSON.stringify({ number: $json.chatId, text: $json.resposta }) }}"

make_node('Verificar inatividade', 'n8n-nodes-base.scheduleTrigger', 1.4, 0, 680,
          {'rule': {'interval': [{'field': 'minutes', 'minutesInterval': 1}]}})
make_node('Listar sessões', 'n8n-nodes-base.dataTable', 1.1, 240, 680, get_all)
make_node('Detectar sessões inativas', 'n8n-nodes-base.code', 2, 480, 680,
          {'mode': 'runOnceForAllItems', 'jsCode': (SOURCE / 'find_inactive.js').read_text(encoding='utf-8')})
make_node('Confirmar sessão inativa', 'n8n-nodes-base.dataTable', 1.1, 720, 680, get_one)
make_node('Preparar aviso de inatividade', 'n8n-nodes-base.code', 2, 960, 680,
          {'mode': 'runOnceForAllItems', 'jsCode': (SOURCE / 'confirm_inactive.js').read_text(encoding='utf-8')})
make_node('Apagar sessão inativa', 'n8n-nodes-base.dataTable', 1.1, 1200, 560, delete)
make_node('Enviar aviso de inatividade', 'n8n-nodes-base.httpRequest', 4.5, 1200, 800, sender)

def edge(source, *targets):
    w['connections'][source] = {'main': [[{'node': target, 'type': 'main', 'index': 0} for target in targets]]}

edge('Verificar inatividade', 'Listar sessões')
edge('Listar sessões', 'Detectar sessões inativas')
edge('Detectar sessões inativas', 'Confirmar sessão inativa')
edge('Confirmar sessão inativa', 'Preparar aviso de inatividade')
edge('Preparar aviso de inatividade', 'Apagar sessão inativa', 'Enviar aviso de inatividade')

w['name'] = 'Atendimento'
w['active'] = False
w['versionId'] = str(uuid.uuid4())
for key in ('shared', 'activeVersionId', 'versionCounter', 'triggerCount', 'createdAt', 'updatedAt'):
    w.pop(key, None)
WORKFLOW.write_text(json.dumps(w, ensure_ascii=True, separators=(',', ':')), encoding='utf-8')
print(f'Compiled {len(w["nodes"])} n8n nodes')
