-- Each branch's stand-in customer is an unregistered buyer, not a "walk-in" (bills never print it).
UPDATE "Customer" SET "name" = 'Unregistered buyer' WHERE "isWalkIn" = true AND "name" = 'Walk In Customer';
