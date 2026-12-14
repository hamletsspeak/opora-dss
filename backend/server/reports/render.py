"""Klar comparison report. Accepts only the server's normalized result on stdin."""
import json
import sys
from pathlib import Path

from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas

FONT_DIR = Path(__file__).resolve().parents[2] / "node_modules/dejavu-fonts-ttf/ttf"
pdfmetrics.registerFont(TTFont("Klar", str(FONT_DIR / "DejaVuSans.ttf")))
pdfmetrics.registerFont(TTFont("KlarBold", str(FONT_DIR / "DejaVuSans-Bold.ttf")))
WIDTH, HEIGHT = A4
LEFT, RIGHT = 38, WIDTH - 38
AREA = RIGHT - LEFT
INK, MUTED, BORDER = "#131E37", "#51627D", "#DFE6F2"
BLUE, GREEN, PALE = "#365FF4", "#078677", "#EFF3FA"
WHITE = "#FFFFFF"
MODES = {
    "MF_WF": "Точные оценки и веса",
    "MU_WF": "Неточные оценки, фиксированные веса",
    "MF_WU": "Точные оценки, неточные веса",
    "MU_WU": "Неточные оценки и веса",
}


def number(n):
    return f"{n:.2f}".replace(".", ",")


def percent(n):
    return f"{n * 100:.1f}".replace(".", ",") + "%"


def wrap(text, width, size, bold=False):
    """Split even long identifiers that have no whitespace."""
    font = "KlarBold" if bold else "Klar"
    line = ""
    for word in str(text).split():
        combined = (line + " " + word).strip()
        if pdfmetrics.stringWidth(combined, font, size) <= width:
            line = combined
            continue
        if line:
            yield line
        line = ""
        for char in word:
            if pdfmetrics.stringWidth(line + char, font, size) > width:
                yield line
                line = ""
            line += char
    if line:
        yield line


class Report:
    def __init__(self, data):
        self.data = data
        self.c = Canvas(sys.stdout.buffer, pagesize=A4, pageCompression=1)
        self.c.setTitle("Klar | " + data["title"][:150])
        self.c.setAuthor("Klar")
        self.page = 0

    def text(self, x, y, value, size=10, color=INK, bold=False, right=False):
        self.c.setFillColor(HexColor(color))
        self.c.setFont("KlarBold" if bold else "Klar", size)
        draw = self.c.drawRightString if right else self.c.drawString
        draw(x, HEIGHT - y, str(value))

    def rect(self, x, y, w, h, color, radius=0):
        self.c.setFillColor(HexColor(color))
        self.c.roundRect(x, HEIGHT - y - h, w, h, min(radius, w / 2), fill=1, stroke=0)

    def new_page(self, continued=False):
        if self.page:
            self.c.showPage()
        self.page += 1
        for offset, color in [(10, BLUE), (5, "#4B8FFF"), (0, "#75C7FF")]:
            p = self.c.beginPath()
            p.moveTo(LEFT, HEIGHT - 34 - offset)
            for x, y in [(10, 29), (20, 34), (10, 39)]:
                p.lineTo(LEFT + x, HEIGHT - y - offset)
            p.close()
            self.c.setFillColor(HexColor(color))
            self.c.drawPath(p, fill=1, stroke=0)
        self.text(LEFT + 27, 45, "Klar", 17, bold=True)
        self.text(LEFT + 90, 43, "ОТЧЁТ О СРАВНЕНИИ", 9, MUTED, True)
        date = self.data["created"]
        self.text(RIGHT, 43, f"{date[8:10]}.{date[5:7]}.{date[:4]}   {date[11:16]} UTC", 9, MUTED, right=True)
        self.rect(LEFT, 60, AREA, 0.8, BORDER)
        self.rect(LEFT, 798, AREA, 0.8, BORDER)
        self.text(LEFT, 817, self.data["id"], 8, MUTED)
        self.text(RIGHT, 817, f"Страница {self.page}", 8, MUTED, right=True)
        self.y = 85
        if continued:
            self.text(LEFT, self.y, self.subtitle, 10, BLUE, True)
            self.y += 25

    def need(self, height):
        if self.y + height <= 786:
            return False
        self.new_page(True)
        return True

    def summary(self, section):
        self.subtitle = section["method"] + "   /   " + MODES[section["mode"]]
        self.new_page()
        for line in wrap(self.data["title"], AREA, 18, True):
            self.need(24)
            self.text(LEFT, self.y, line, 18, bold=True)
            self.y += 23
        names = ", ".join(section["leaders"])
        lines = list(wrap(names, 340, 14, True))
        label = "Лидер" if len(section["leaders"]) == 1 else "Равная доля первых мест"
        if len(lines) > 2 and len(section["leaders"]) > 1:
            lines = [f"Лидеров с одинаковой долей — {len(section['leaders'])}"]
        height = 50 + len(lines) * 17
        self.need(height + 45)
        self.text(LEFT, self.y, self.subtitle, 10, BLUE, True)
        if self.data["demo"]:
            self.text(RIGHT, self.y, "Демонстрационные данные", 8.5, MUTED, right=True)
        self.y += 15
        self.rect(LEFT, self.y, AREA, height, "#192B56", 11)
        self.text(LEFT + 16, self.y + 21, label, 9.5, "#BACFFF")
        for i, line in enumerate(lines):
            self.text(LEFT + 16, self.y + 43 + i * 17, line, 14, WHITE, True)
        self.text(RIGHT - 16, self.y + 33, percent(section["ranking"][0]["best"]), 21, WHITE, True, True)
        self.text(RIGHT - 16, self.y + 50, "первых мест", 9, "#D5E4FF", right=True)
        self.y += height + 21
        items = [f"Вариантов в рейтинге — {len(section['ranking'])}", f"Критериев — {len(section['weights'])}",
                 f"Итераций — {section['iterations']:,}".replace(",", " "), f"Seed — {section['seed']}"]
        self.text(LEFT, self.y, "     •     ".join(items), 8.8, MUTED)
        self.y += 32

    def chart(self, rows, ranking):
        def heading():
            self.text(LEFT, self.y, "Частота первого места" if ranking else "Средние веса критериев", 12.5, bold=True)
            self.y += 19
            self.text(LEFT, self.y, "Вариант" if ranking else "Критерий", 8.5, MUTED)
            self.text(LEFT + 185, self.y, "0%", 8, MUTED)
            self.text(LEFT + 340, self.y, "100%", 8, MUTED, right=True)
            self.text(LEFT + 390, self.y, "Доля" if ranking else "Вес", 8.5, MUTED, right=True)
            self.text(RIGHT, self.y, "Среднее место" if ranking else "Предпочтение", 8.5, MUTED, right=True)
            self.rect(LEFT, self.y + 6, AREA, 0.7, BORDER)
            self.y += 24

        first = True
        for idx, row in enumerate(rows):
            bold = ranking and abs(row["best"] - rows[0]["best"]) <= 1e-12
            label = (str(idx + 1) + ". " if ranking else "") + row["name"]
            lines = list(wrap(label, 175, 9.5, bold)) or ["—"]
            height = max(25, len(lines) * 12 + 11)
            if self.need(height + (45 if first else 0)) or first:
                heading()
                first = False
            for i, line in enumerate(lines):
                self.text(LEFT, self.y + i * 12, line, 9.5, INK, bold)
            value = row["best" if ranking else "mean"]
            color = (BLUE if bold else "#88AAFF") if ranking else GREEN
            self.rect(LEFT + 185, self.y - 7, 155, 7, PALE, 3.5)
            if value > 0:
                self.rect(LEFT + 185, self.y - 7, min(1, value) * 155, 7, color, 3.5)
            self.text(LEFT + 390, self.y, percent(value), 9.5, INK, True, True)
            detail = number(row["rank"]) if ranking else ("Меньше лучше" if row["direction"] == "min" else "Больше лучше")
            self.text(RIGHT, self.y, detail, 9, MUTED, right=True)
            self.y += height
        self.y += 9

    def note(self, title, text):
        lines = list(wrap(text, AREA - 25, 9.5))
        self.need(min(len(lines), 4) * 14 + 35)
        self.text(LEFT, self.y, title, 11, bold=True)
        self.y += 20
        for line in lines:
            self.need(15)
            self.rect(LEFT, self.y - 10, 2.5, 14, BLUE)
            self.text(LEFT + 12, self.y, line, 9.5, MUTED)
            self.y += 14
        self.y += 15

    def draw(self):
        for section in self.data["sections"]:
            self.summary(section)
            self.chart(section["ranking"], True)
            self.chart(section["weights"], False)
            summary = section.get("summary") or self.data.get("explanation")
            if summary:
                self.note("Вывод по расчёту", summary)
            notes = ["Доля первых мест относится к заданным условиям расчёта. При равенстве оценок вклад делится между лидерами."]
            if section.get("agreement") is not None:
                notes.append("Состав лидеров совпал у всех методов в " + percent(section["agreement"]) + " симуляций.")
            if section["excluded"]:
                notes.append(f"Исключено по ограничениям — {section['excluded']}.")
            if self.data.get("failedModes"):
                notes.append("Режимы без результата — " + ", ".join(self.data["failedModes"]) + ".")
            self.note("Как читать графики", " ".join(notes))
        self.c.save()


if __name__ == "__main__":
    Report(json.load(sys.stdin.buffer)).draw()
