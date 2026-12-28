# Tutorial scripts (point 18)

Eight short videos, each with a one-page PDF. Each is a single task done from start to finish on
a clean demo business. Record them from this branch's build, since they show the screens from
items 1–10.

**How to use these scripts**
- **Narration** is what you say. **Screen** is what you do. Paraphrase freely; keep the order.
- Rehearse each one once on the demo business before recording. Where a label on screen differs
  from the script, say what the screen says and fix the script.
- Aim for 3–5 minutes per video. A viewer who wants more presses the **?** button: every screen
  has its own guided tour, so the videos don't need to cover every field.
- **PDF:** the "Checklist" at the end of each script, plus 3–4 screenshots from the recording.

**Demo business, set up once before recording**
- Name "Sharma General Store", Karnataka, GST registration Regular, a valid test GSTIN.
- Items: one taxable item with HSN (e.g. a kettle, HSN 8516, 18%), one exempt item (rice, HSN
  1006), one with a barcode.
- Customers: one walk-in sale's worth of nothing. Add a registered customer with a GSTIN from
  another state, and a credit customer from Karnataka with payment terms of 30 days.
- A supplier with a GSTIN.
- Use made-up names, GSTINs and bank details only. Nothing on screen should belong to a real
  person or business.

---

## 1. Register your business and set it up (5 min)

**Goal:** from a new install to a business that can sell.

| Screen | Narration |
|---|---|
| Open the app: the Welcome screen. | "When you open the app for the first time, it asks how this computer will be used. For your first counter, choose to set up a new business." |
| Fill in Business name and Business code. | "Type the shop's name as it should appear on bills. The business code is short; staff type it when they sign in on another computer." |
| GST registration: choose Regular, type the GSTIN. Point at State. | "Choose how you are registered for GST. If you have a GSTIN, type it: the state is taken from it. Composition shops choose Composition and their category. If you aren't registered, choose Unregistered; bills then don't show GST." |
| Invoice code. | "The invoice code starts every bill number, so bills from each branch are easy to tell apart." |
| Owner account: username, email, password. | "This is the account you sign in with. You'll add cashiers later, each with their own login." |
| Save. The recovery code screen. | "Write down this recovery code and keep it somewhere safe. It's the only way back in if you forget the owner password." |
| Settings → Business. Point at GSTR-1 filing, Round off, Admins cancel bills within. | "In Settings, check a few things once. GSTR-1 filing: monthly, or quarterly if you're in the QRMP scheme. Round-off for bill totals. And how long admins may cancel a bill." |
| Settings → Cashiers. Add one cashier. | "Add each cashier with their own username. Tick only what they may do: discounts, credit notes, selling past stock." |

**Say once:** "If your GSTIN is typed wrong, the app tells you now. That's better than the GST
portal rejecting your return later."

**Checklist:** business name and code · GST registration and GSTIN · invoice code · recovery code
written down · GSTR-1 filing frequency · one cashier added.

---

## 2. Add your items and opening stock (4 min)

**Goal:** items with the right GST and HSN, and what's on the shelf.

| Screen | Narration |
|---|---|
| Items → Add an item. Fill name, code, unit, price, GST %, HSN code. | "Every item needs a price and a GST rate. Add the HSN code too: the app saves an item without one, but GSTR-1 then shows it as an error to fix before you can file." |
| Supply type: Exempt for rice. | "For goods with no GST, such as loose rice, choose Exempt or Nil rated rather than 0% taxable. Your return reports them separately." |
| Items → Import. Show the template. | "With many items, download the template, fill it in a spreadsheet and upload it. The app shows any row it can't read before saving anything." |
| Inventory → an item → Correct the count / opening stock. | "Then enter what you have on hand today. From now on purchases add to it and sales take from it." |

**Checklist:** HSN on every item · exempt items marked exempt · opening stock entered · barcode
labels printed (Barcode Labels) if you use them.

---

## 3. Sell: open the till, bill, and close the day (5 min)

**Goal:** a day at the counter.

| Screen | Narration |
|---|---|
| Open Register: branch, counter, opening cash. | "Each morning, open the register: choose your counter and count the cash in the drawer." |
| POS: scan or search an item, change quantity. | "Scan a barcode or search by name. Tap the quantity to change it." |
| Customer: leave it empty, then pay by cash. Show the slip. | "For a counter sale you don't need a customer. The slip prints without one. If you type a name, it's printed." |
| New order. Choose the registered customer from another state. | "For a business buyer, pick them as the customer. Their GSTIN goes on the tax invoice, and because they're in another state the app charges IGST instead of CGST and SGST." |
| Pay by UPI with a reference. Show the A4 invoice. | "Take payment in any mix of cash, card, UPI or wallet." |
| Hold an order, then bring it back. | "If a customer steps away, hold the order and serve the next one." |
| Close the register: count cash. | "At the end of the day, count the drawer. The app shows what it expected, and the difference." |

**Say once:** "A bill can be cancelled only until that month's GSTR-1 is filed. After that, use a
credit note instead. Video 5 shows how."

**Checklist:** open register each morning · customer only when needed · registered buyers chosen
as the customer · close and count each evening.

---

## 4. Purchases and suppliers (5 min)

**Goal:** record what you bought, pay for it, and send goods back.

| Screen | Narration |
|---|---|
| Suppliers → Add a supplier, with GSTIN and payment terms. | "Add each supplier once, with their GSTIN. Payment terms tell the app when you need to pay them." |
| Purchases → New Purchase: supplier, their invoice number and date, lines with unit cost and GST %. | "Type the supplier's own invoice number and date exactly as on their bill. Your GST credit goes by their invoice date, and your accountant matches it against GSTR-2B." |
| Save. Stock has gone up. | "Saving adds the goods to stock." |
| Suppliers → What you owe → Pay a supplier. | "When you pay, record it here so you always know what's still owed." |
| Open the purchase → return 2 items → reason. Show the debit note. | "If goods come back to the supplier, return them from the purchase. The app issues a debit note with its own number and takes the GST credit back." |

**Checklist:** supplier GSTIN · supplier's invoice number and date typed exactly · payments
recorded · returns made from the purchase, not by correcting stock.

---

## 5. Credit notes (5 min)

**Goal:** goods come back, and the money goes the right way.

| Screen | Narration |
|---|---|
| Credit Notes → New Credit Note. Search the bill. | "When a customer returns goods, find the original bill. A credit note always points to a bill." |
| Return qty on one line, Reason. | "Choose how many come back and why. The GST goes back in proportion." |
| Point at "What is left". | "The value first comes off what's still unpaid on that bill. Anything left can come off the customer's other bills, go to their wallet as advance, be refunded, or be given as replacement goods." |
| Make it. Show the printed credit note. | "The printed credit note carries the original invoice number and both GSTINs, as the rules require." |
| An unregistered buyer's bill. | "For an unregistered buyer, what's left is refunded or replaced." |
| A registered buyer's bill from last year (on the demo). | "There's a time limit. For a registered buyer, GST on a bill can be reduced only until 30 November after the end of its financial year. After that, the app refuses, and you settle with the buyer outside GST." |

**Checklist:** always from the bill · a reason every time · check where the value goes · mind the
30 November limit for business buyers.

---

## 6. Bank details, terms and the payment QR (3 min)

**Goal:** bills that tell the customer how and when to pay.

| Screen | Narration |
|---|---|
| Settings → Business → How customers pay you. Fill account holder, bank, account number, IFSC, UPI ID. | "Type your bank account and UPI ID once." |
| Tick Print bank details on bills, and Print a payment QR. | "Choose to print them. The QR is for exactly what the bill still owes, so the customer scans and pays the right amount." |
| Settings → Branches → a branch → This branch's own bank account. | "A branch with its own account can override it here." |
| Customers → the credit customer → payment terms 30 days. Make a credit bill; show the due date on it. | "Give credit customers payment terms. Their bills then print the due date." |

**Checklist:** account and IFSC checked twice · UPI ID tested with a ₹1 payment · terms on each
credit customer.

---

## 7. Customer credit: who owes you, and collecting it (5 min)

**Goal:** sell on credit and get paid.

| Screen | Narration |
|---|---|
| Customers → the credit customer → Opening balance. | "If a customer already owed you before you started using the app, enter it once as the opening balance, with the date." |
| POS: a bill on credit for this customer. | "To sell on credit, choose the customer and leave part or all of it unpaid." |
| Customers → Who owes you / What customers owe. Point at Overdue. | "This list shows who owes what, and what's overdue by their terms." |
| Receive payment: amount, mode. Show it settling the oldest bill first. | "When they pay, record it here. It settles their oldest bill first, and the statement shows which bills it paid." |
| Statement of account, choose a financial year, print or email. | "The statement shows every bill, payment and credit note, with the balance after each. Choose the financial year, then print or email it." |

**Say once:** "Receipts need the server: a counter working offline can't record them. Take them
when you're back online."

**Checklist:** opening balances entered once · credit only to customers with terms · payments
recorded the day they come in · statements sent monthly.

---

## 8. For your accountant: returns and registers (5 min)

**Goal:** everything the accountant needs, without exporting raw data.

| Screen | Narration |
|---|---|
| GST Returns → GSTR-1, a month. Problems panel. | "Pick the return and the period. Fix anything marked as an error first: it's what the portal would reject." |
| Download GSTR-1 JSON; Offline Tool CSVs (zip). | "Download the JSON to upload on the portal, or the CSVs if your accountant prepares the return in the GST Offline Tool." |
| Mark filed. | "After filing, mark it filed. From then on, bills in that month can't be cancelled; use credit notes." |
| Quarterly filers: IFF. | "In the QRMP scheme, use IFF in the first two months of each quarter to pass on business-buyer invoices early." |
| GSTR-3B. | "GSTR-3B shows the tax on your sales and the credit from your purchases. Check the credit against GSTR-2B before filing." |
| GSTR-9, a financial year. | "GSTR-9 is a working report for the annual return. Tax actually paid comes from the GSTR-3Bs you filed." |
| Reports → Registers: choose a financial year, download CSV. | "The sales, purchase, credit-note and debit-note registers, for any financial year, as spreadsheets." |
| Activity, choose a year. | "And every change anyone made is kept here. It opens on the last 90 days, and older entries are a choice away. Nothing is ever deleted." |

**Checklist:** errors fixed before download · mark each return filed · GSTR-3B credit checked
against GSTR-2B · registers sent each year.

---

## Before you publish

- Check every screen in the recordings against the latest build. If a label or step changed,
  re-record that clip.
- Have the accountant watch video 5 (credit notes) and video 8 (returns) before publishing,
  since those make GST claims.
- Captions: export the narration as subtitles. Many shop owners watch on a phone without sound.
- Hindi versions: the same scripts translate directly. Record over the same screen captures.
