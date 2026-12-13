#!/usr/bin/env python3
"""Builds the four synthetic proposal PDFs the task-list tests read. Made-up customers and numbers only.
Run: python3 make_fixtures.py   (needs reportlab). The PDFs are committed, so tests never need Python."""
from reportlab.pdfgen import canvas
import os

HERE = os.path.dirname(os.path.abspath(__file__))
H, HB = "Helvetica", "Helvetica-Bold"


def pdf(name):
    c = canvas.Canvas(os.path.join(HERE, name), pagesize=(612, 792), invariant=1)
    c.setTitle("Synthetic proposal")
    return c


def put(c, x, y, text, font=H, size=9):
    c.setFont(font, size)
    c.drawString(x, y, text)


def right(c, xr, y, text, font=H, size=9):
    c.setFont(font, size)
    c.drawRightString(xr, y, text)


# A: lump-sum bid with bulleted scope, optional adds and price rows
c = pdf("JR90001 - Lump Sum - 12 Test Lane.pdf")
c.setFont(HB, 12); c.drawCentredString(306, 638, "ELECTRICAL BID PROPOSAL")
put(c, 140, 627, "Service Upgrade and Device Remediation", H, 10)
for i, (lab, val) in enumerate([("Date", "November 17, 2026"), ("Job No.", "JR90001-Test"), ("Client", "Test Customer"), ("Address", "12 Test Lane, Testville, MO 63000")]):
    put(c, 50, 610 - i * 14, lab, HB); put(c, 100, 610 - i * 14, val)
c.setFont(HB, 10); c.drawCentredString(306, 530, "LUMP SUM BID")
c.drawCentredString(306, 508, "$3,400.00")
c.setFont(H, 9); c.drawCentredString(306, 497, "Three thousand four hundred and 00/100 dollars.")
put(c, 199, 476, "OPTIONAL ADDS - not included in the lump sum above", HB)
put(c, 78, 456, "Smoke alarm, each:", HB); put(c, 153, 456, " $125.00")
put(c, 50, 384, "Test Electric proposes to furnish and install the electrical work described below at 12 Test Lane. Total $3,400.00.")
put(c, 52, 310, "SCOPE OF WORK", HB)
y = 293
def bullet(title, lines, y):
    put(c, 52, y, "\u2022")
    first = True
    for ln in lines:
        if first and title:
            put(c, 62, y, title, HB); w = c.stringWidth(title, HB, 9)
            put(c, 62 + w, y, " " + ln)
        else:
            put(c, 62, y, ln)
        first = False
        y -= 10
    return y - 2
y = bullet("Panel replacement.", ["Remove the existing 100 amp panel and install a new 100 amp main-breaker panel", "in the same location. A typed circuit directory will be provided."], y)
y = bullet("Grounding at the meter base.", ["Install two ground rods and a #6 copper grounding electrode conductor, at $450.00 each ($900.00 total)."], y)
y = bullet("Permit and inspection.", ["Electrical permit application and required inspections. Permit fees are not included and will be billed at cost."], y)
y = bullet("", ["Coordinate the utility disconnect and reconnect. This price assumes one trip."], y)
put(c, 52, 190, "ASSUMPTIONS & CLARIFICATIONS", HB)
put(c, 52, 177, "\u2022"); put(c, 62, 177, "Existing service is assumed serviceable.")
put(c, 45, 150, "Panel replacement"); put(c, 527, 150, "$2,575.00")
put(c, 45, 137, "Grounding"); put(c, 527, 137, "$825.00")
put(c, 45, 124, "Total Lump Sum", HB); put(c, 518, 124, "$3,400.00", HB)
put(c, 158, 34, "Test Electric  \u00b7  555-0100  \u00b7  Licensed electrical contractor  \u00b7  St. Louis, Missouri")
c.showPage(); c.save()

# B: itemized table with price and amount-in-words columns, no scope section
c = pdf("JR90002 - Itemized - 7 Sample Court.pdf")
c.setFont(HB, 12); c.drawCentredString(306, 638, "ELECTRICAL BID PROPOSAL")
put(c, 111, 627, "Ceiling Fan and Fixture", H, 10)
put(c, 50, 582, "Client", HB); put(c, 100, 582, "Sample Customer")
put(c, 50, 567, "Address", HB); put(c, 100, 567, "7 Sample Court, Testville, MO 63000")
put(c, 49, 553, "#", HB); put(c, 71, 553, "ITEM", HB); put(c, 540, 553, "PRICE", HB)
put(c, 71, 536, "Primary bedroom ceiling fan.", HB); put(c, 190, 536, " Install a customer-supplied ceiling fan using attic")
right(c, 563, 521, "$350.00", HB)
put(c, 71, 527, "access above; new fan-rated box and a toggle wall switch.")
put(c, 49, 518, "1")
right(c, 563, 514, "Three hundred fifty and 00/100 dollars.")
put(c, 71, 509, "Labor: 3 hours at $100 per hour = $300.00")
put(c, 71, 500, "Materials: fan-rated box, wire and switch = $50.00")
put(c, 71, 487, "Dining room chandelier replacement.", HB); put(c, 215, 487, " Hang the customer-supplied fixture on the existing box.")
right(c, 563, 481, "$100.00", HB)
put(c, 49, 478, "2")
right(c, 563, 473, "One hundred and 00/100 dollars.")
put(c, 71, 451, "TOTAL - ITEMS 1 AND 2", HB); right(c, 563, 451, "$450.00", HB)
put(c, 50, 426, "Test Electric proposes to install the items above. Both items together total $450.00.")
c.showPage(); c.save()

# C: old PN form, one "- task" per line, total written out in words
c = pdf("PN9003.pdf")
put(c, 547, 715, "PN", HB); put(c, 562, 715, "9003")
put(c, 126, 715, "Test Customer"); put(c, 123, 690, "1 Test Way"); put(c, 410, 690, "55 Job Site Rd. Testville MO.")
tasks = [
    "- Wire, supply, and install 200 amp overhead service 40/60 panel with an outside disconnect per 2020NEC",
    "- Wire, and hang - 9 interior lighting outlets. (priced for a basic fixture not weighing in excess of 30 pounds, extensive",
    "assembly could incur an extra charge based on our hourly rate).",
    "- Wire, brace, and hang - 5 - ceiling fans. (Fans supplied by others)",
    "- Wire for - 7 - dedicated 20amp circuits, 1- Dishwasher outlet, 1- Microwave outlet.",
]
y = 599
for t in tasks:
    x = 24 if t.startswith("-") else 31
    put(c, x, y, t); y -= 20
put(c, 50, 241, "Fourteen Thousand Nine Hundred " + "-" * 80)
put(c, 390, 176, "Joe Robinson")
c.showPage(); c.save()

# D: numbered rows with a $ column and a revised total
c = pdf("PN9004 - Extension.pdf")
put(c, 258, 763, "Proposal", HB)
put(c, 32, 623, "Proposal Submitted To:"); put(c, 42, 613, "Test Customer")
put(c, 310, 600, "Job Location"); put(c, 314, 591, "9 Extension Dr., Testville, MO")
put(c, 40, 525, "We hereby submit specifications and estimates for:")
put(c, 40, 507, "Original proposal PN9004 approved and signed 04/15/2026 for $2,800.00.")
put(c, 40, 487, "Additional Work", HB)
put(c, 40, 471, "1."); put(c, 52, 471, "Wire, supply, and install 4 wafer style can lights in each bedroom, switched from one location."); right(c, 575, 471, "$1,600.00")
put(c, 52, 460, "Four bedrooms in total.")
put(c, 40, 441, "2."); put(c, 52, 441, "Add two (2) ceiling fans."); right(c, 573, 441, "$350.00")
put(c, 40, 423, "3."); put(c, 52, 423, "Run a new 15 amp circuit in 1/2 in. EMT conduit, approx. 30 ft, to the attic."); right(c, 568, 423, "$[TBD]")
put(c, 40, 354, "Revised total", HB); put(c, 326, 354, "$1,950.00 plus circuit work (TBD)", HB)
put(c, 42, 218, "We propose hereby to furnish material and labor - complete in accordance with the above specifications for the sum of:")
c.showPage(); c.save()

# E: a document with prices and no task list (no scope, no rows): must come back "not available"
c = pdf("Load Calc - not a proposal.pdf")
put(c, 50, 700, "LOAD CALCULATION", HB)
put(c, 50, 680, "General lighting 2,400 VA   Range 8,000 VA   Total 14,400 VA  Service size 100 amp  Cost $1,200.00")
c.showPage(); c.save()
print("ok")
