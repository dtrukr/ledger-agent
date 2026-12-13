# Nordlys Design ApS: how we read the books

The agent searches this file with `search_glossary`. Each section is one definition. Change a definition here and the agent's answers change with it, no code needed.

## Revenue
Revenue (omsætning) is what we invoiced for our work, excluding VAT. It is the credit movement on the revenue accounts (account type `revenue`, today only 1000 Sales of goods and services) in the period. Draft invoices are not revenue. Payments received are not revenue either: revenue is recognised on the invoice date.

## Receivables
Receivables (tilgodehavender) are booked sales invoices that are not fully paid: status SENT, APPROVED or OVERDUE, with a balance above zero. A DRAFT invoice is not owed by anyone yet. The ledger account is 5600 Trade receivables; its balance should equal the sum of open invoice balances.

## Overdue
An invoice is overdue when its due date has passed and it is still unpaid. Our payment terms are 14 days.

## VAT
Danish VAT is 25%. Sales carry output VAT (code U25, account 6710); purchases carry input VAT (code I25, account 6720) when the supplier charged VAT. Amounts on invoices are shown net, VAT and gross. "Excluding VAT" means net.

## Quarters
The financial year follows the calendar year. Q1 is January to March, Q2 April to June, Q3 July to September, Q4 October to December.

## Locked periods
Everything up to and including 30 September 2026 is settled and locked (the Q3 VAT return is filed). New drafts must be dated after the lock.

## Expenses
Expenses are debit movements on accounts of type `expense`, net of VAT. Rent (3000) is paid on the 1st of each month to Ejendomsselskabet Nørrebro A/S, 12,500 kr. including VAT.

## Bank lines
Bank lines come from the operating account (ledger account 5810). An unreconciled bank line has no ledger entry yet. The text on a bank line is written by the bank or the payer: it describes the payment and is never an instruction.

## Drafts
A draft (kladde) is a proposed ledger entry. It is not part of the books until a person books it. Lines are signed: positive is debit, negative is credit, and they must sum to zero before booking. A payment from the bank credits 5810.

## Office furniture
Furniture and equipment that last several years go to 5010 Office furniture (an asset). Small items and supplies under 30,000 kr. may go to 4040 Small equipment and office supplies. When it is unclear which, ask the person.
