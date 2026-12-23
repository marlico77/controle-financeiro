import unittest
from datetime import datetime
from types import SimpleNamespace
from zoneinfo import ZoneInfo

from gateway.config import Platform

from . import register
from . import FinanceMenu, format_dues, greeting


ZONE = ZoneInfo("America/Sao_Paulo")


class GreetingTests(unittest.TestCase):
    def test_time_boundaries(self):
        for hour, minute, expected in (
            (4, 59, "Boa noite!"),
            (5, 0, "Bom dia!"),
            (12, 0, "Bom dia!"),
            (12, 1, "Boa tarde!"),
            (18, 0, "Boa tarde!"),
            (18, 1, "Boa noite!"),
        ):
            with self.subTest(hour=hour, minute=minute):
                self.assertEqual(greeting(datetime(2026, 12, 23, hour, minute, tzinfo=ZONE)), expected)

    def test_all_months_are_reported_as_paid_or_pending(self):
        answer = format_dues({"year": 2026, "paid": ["Janeiro", "Dezembro"]})
        self.assertIn("Janeiro   | Pago", answer)
        self.assertIn("Fevereiro | Pendente", answer)
        self.assertIn("Dezembro  | Pago", answer)
        self.assertEqual(sum(f"{month:<9} |" in answer for month in (
            "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
            "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro",
        )), 12)


class FlowTests(unittest.IsolatedAsyncioTestCase):
    async def test_menu_and_normalized_cpf(self):
        calls = []

        async def lookup(username, cpf):
            calls.append((username, cpf))
            return {"year": 2026, "paid": ["Janeiro"]}

        clock = lambda: datetime(2026, 12, 23, 12, 1, tzinfo=ZONE)
        flow = FinanceMenu(lookup, clock)
        self.assertIn("Boa tarde!", await flow.handle("chat-a", "Oi"))
        self.assertIn("usuário", await flow.handle("chat-a", "1"))
        self.assertIn("CPF", await flow.handle("chat-a", "membro.teste"))
        answer = await flow.handle("chat-a", "123.456.789-09")
        self.assertEqual(calls, [("membro.teste", "12345678909")])
        self.assertIn("Janeiro   | Pago", answer)
        self.assertIn("Fevereiro | Pendente", answer)
        self.assertNotIn("12345678909", answer)
        self.assertIn("1️⃣ Mensalidade", await flow.handle("chat-a", "Olá novamente"))

    async def test_bad_cpf_and_encerrar(self):
        async def lookup(_username, _cpf):
            return None

        flow = FinanceMenu(lookup)
        await flow.handle("chat-b", "Oi")
        await flow.handle("chat-b", "1")
        await flow.handle("chat-b", "usuario")
        self.assertIn("11 dígitos", await flow.handle("chat-b", "123"))
        self.assertIn("usuário novamente", await flow.handle("chat-b", "12345678909"))
        self.assertIn("encerrado", await flow.handle("chat-b", "2"))

    async def test_five_failed_attempts_block_more_queries(self):
        calls = 0

        async def lookup(_username, _cpf):
            nonlocal calls
            calls += 1
            return None

        flow = FinanceMenu(lookup)
        await flow.handle("chat-c", "Oi")
        await flow.handle("chat-c", "1")
        for _ in range(5):
            await flow.handle("chat-c", "usuario")
            answer = await flow.handle("chat-c", "12345678909")
        self.assertIn("Limite de tentativas", answer)
        self.assertEqual(calls, 5)
        await flow.handle("chat-c", "Oi")
        await flow.handle("chat-c", "1")
        await flow.handle("chat-c", "usuario")
        self.assertIn("Limite de tentativas", await flow.handle("chat-c", "12345678909"))
        self.assertEqual(calls, 5)

    async def test_whatsapp_hook_skips_agent_and_other_platforms_are_untouched(self):
        class Context:
            def register_hook(self, name, callback):
                self.name, self.callback = name, callback

        class Adapter:
            def __init__(self):
                self.sent = []

            async def send(self, chat_id, content):
                self.sent.append((chat_id, content))
                return SimpleNamespace(success=True)

        context, adapter = Context(), Adapter()
        register(context)
        self.assertEqual(context.name, "pre_gateway_dispatch")
        gateway = SimpleNamespace(adapters={Platform.WHATSAPP: adapter})
        source = SimpleNamespace(platform=Platform.WHATSAPP, chat_id="chat-d", chat_type="dm", is_bot=False)
        event = SimpleNamespace(source=source, text="Oi")
        self.assertEqual((await context.callback(event, gateway))["action"], "skip")
        self.assertEqual(len(adapter.sent), 1)
        self.assertIn("1️⃣ Mensalidade", adapter.sent[0][1])
        source.chat_type = "group"
        self.assertEqual((await context.callback(event, gateway))["action"], "skip")
        self.assertEqual(len(adapter.sent), 1)
        source.platform = Platform.TELEGRAM
        self.assertIsNone(await context.callback(event, gateway))


if __name__ == "__main__":
    unittest.main()
