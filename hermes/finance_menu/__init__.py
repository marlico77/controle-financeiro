"""Deterministic WhatsApp dues menu. No message reaches the language model."""

import asyncio
import json
import logging
import re
import urllib.request
from dataclasses import dataclass
from datetime import datetime
from zoneinfo import ZoneInfo

from hermes_cli.config import get_env_value


LOG = logging.getLogger(__name__)
ZONE = ZoneInfo("America/Sao_Paulo")
MONTHS = (
    "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
    "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro",
)
MCP_URL = "https://www.tribodedavi.net.br/mcp/finance"
SESSION_SECONDS = 15 * 60
FAILURE_WINDOW_SECONDS = 60 * 60
MAX_FAILURES = 5


@dataclass
class Session:
    step: str
    updated_at: float
    username: str = ""


def greeting(now):
    hour, minute = now.hour, now.minute
    if (hour, minute) >= (5, 0) and (hour, minute) <= (12, 0):
        return "Bom dia!"
    if (hour, minute) >= (12, 1) and (hour, minute) <= (18, 0):
        return "Boa tarde!"
    return "Boa noite!"


def menu(now):
    return (
        f"{greeting(now)}\n\n"
        "Seja bem-vindo(a) ao atendimento automatizado da Tribo de Davi.\n\n"
        "Eu sou o assistente virtual Davi e estou aqui para agilizar o seu atendimento!\n"
        "Como posso ajudar você hoje? Digite o número da opção desejada ou escreva o que precisa:\n\n"
        "1️⃣ Mensalidade\n"
        "2️⃣ Encerrar atendimento"
    )


def format_dues(result):
    if result.get("year") != 2026 or not isinstance(result.get("paid"), list):
        raise ValueError("Resposta de mensalidades inválida")
    paid = set(result["paid"])
    if not paid.issubset(MONTHS):
        raise ValueError("Mês inválido na resposta de mensalidades")
    lines = ["📅 *Mensalidades de 2026*", "", "```"]
    lines.extend(f"{month:<9} | {'Pago' if month in paid else 'Pendente'}" for month in MONTHS)
    lines.extend(["```", "", "🔄 Envie qualquer mensagem para abrir o menu novamente."])
    return "\n".join(lines)


class FinanceMenu:
    def __init__(self, lookup, clock=None):
        self.lookup = lookup
        self.clock = clock or (lambda: datetime.now(ZONE))
        self.sessions = {}
        self.failures = {}
        self.locks = {}

    async def handle(self, chat_id, message):
        lock = self.locks.setdefault(chat_id, asyncio.Lock())
        async with lock:
            return await self._handle(chat_id, (message or "").strip())

    async def _handle(self, chat_id, message):
        now = self.clock()
        timestamp = now.timestamp()
        session = self.sessions.get(chat_id)
        if session and timestamp - session.updated_at > SESSION_SECONDS:
            self.sessions.pop(chat_id, None)
            session = None

        if session is None or message.casefold() in {"menu", "início", "inicio"}:
            self.sessions[chat_id] = Session("menu", timestamp)
            return menu(now)

        if message in {"2", "2. Encerrar"}:
            self.sessions.pop(chat_id, None)
            return "Atendimento encerrado. Envie qualquer mensagem para começar novamente."

        if session.step == "menu":
            if message not in {"1", "1. Mensalidades"}:
                return menu(now)
            self.sessions[chat_id] = Session("username", timestamp)
            return "Informe seu nome de usuário cadastrado. Para encerrar, digite 2️⃣"

        if session.step == "username":
            if not 2 <= len(message) <= 255:
                return "Informe um nome de usuário válido, ou digite 2 para encerrar."
            self.sessions[chat_id] = Session("cpf", timestamp, message)
            return "Informe seu CPF cadastrado, com ou sem pontos e traço. Para encerrar, digite 2."

        if session.step == "cpf":
            cpf = re.sub(r"\D", "", message)
            if len(cpf) != 11:
                return "O CPF deve ter 11 dígitos. Envie novamente, com ou sem pontuação."
            count, started = self.failures.get(chat_id, (0, timestamp))
            if timestamp - started >= FAILURE_WINDOW_SECONDS:
                count, started = 0, timestamp
            if count >= MAX_FAILURES:
                self.sessions.pop(chat_id, None)
                return "Limite de tentativas atingido. Tente novamente mais tarde."
            try:
                result = await self.lookup(session.username, cpf)
            except Exception:
                LOG.error("Consulta financeira indisponível")
                return "A consulta está indisponível no momento. Tente enviar o CPF novamente mais tarde."
            if result is None:
                count += 1
                self.failures[chat_id] = (count, started)
                if count >= MAX_FAILURES:
                    self.sessions.pop(chat_id, None)
                    return "Não foi possível validar os dados. Limite de tentativas atingido."
                self.sessions[chat_id] = Session("username", timestamp)
                return "Não foi possível validar os dados. Informe o usuário novamente ou digite 2 para encerrar."
            try:
                answer = format_dues(result)
            except ValueError:
                LOG.error("Resposta financeira inesperada")
                return "A consulta está indisponível no momento. Tente enviar o CPF novamente mais tarde."
            self.sessions.pop(chat_id, None)
            self.failures.pop(chat_id, None)
            return answer

        self.sessions[chat_id] = Session("menu", timestamp)
        return menu(now)


def _lookup_sync(username, cpf):
    token = get_env_value("FINANCE_MCP_TOKEN")
    if not token:
        raise RuntimeError("Token MCP ausente")
    body = json.dumps({
        "jsonrpc": "2.0", "id": 1, "method": "tools/call",
        "params": {
            "name": "consultar_mensalidades_2026",
            "arguments": {"usuario": username, "cpf": cpf},
        },
    }).encode("utf-8")
    request = urllib.request.Request(
        MCP_URL, data=body, method="POST",
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "User-Agent": "Hermes-Finance-Menu/1.0",
        },
    )
    with urllib.request.urlopen(request, timeout=12) as response:
        payload = json.load(response)
    result = payload.get("result") or {}
    if result.get("isError"):
        return None
    if payload.get("error") or not isinstance(result.get("structuredContent"), dict):
        raise ValueError("Resposta MCP inesperada")
    return result["structuredContent"]


async def lookup(username, cpf):
    return await asyncio.to_thread(_lookup_sync, username, cpf)


def register(ctx):
    flow = FinanceMenu(lookup)

    async def handle_whatsapp(event, gateway, **_kwargs):
        source = event.source
        platform = getattr(source.platform, "value", source.platform)
        if platform != "whatsapp":
            return None
        if source.is_bot:
            return {"action": "skip", "reason": "finance-menu-bot-message"}
        # Financial records are provided only in direct chats.
        if source.chat_type != "dm":
            return {"action": "skip", "reason": "finance-menu-groups-disabled"}
        try:
            response = await flow.handle(source.chat_id, event.text)
            adapter = next(
                (item for key, item in gateway.adapters.items()
                 if getattr(key, "value", key) == "whatsapp"), None,
            )
            if adapter is None:
                LOG.error("Adaptador WhatsApp indisponível")
            else:
                sent = await adapter.send(source.chat_id, response)
                if not sent.success:
                    LOG.error("Falha ao enviar resposta do menu financeiro")
        except Exception:
            # Never fall through to the general-purpose agent on a failure.
            LOG.exception("Falha no menu financeiro")
        return {"action": "skip", "reason": "finance-menu-handled"}

    ctx.register_hook("pre_gateway_dispatch", handle_whatsapp)
