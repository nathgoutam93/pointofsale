-- Purchase returns are numbered as debit notes, in a series per branch and financial year.
ALTER TYPE "DocumentKind" ADD VALUE 'DEBIT_NOTE';
