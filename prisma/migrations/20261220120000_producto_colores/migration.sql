-- Atributo Color de los productos, con foto por color. Solo aditiva: una tabla nueva y sus indices.
BEGIN;

CREATE TABLE IF NOT EXISTS "ProductColor" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "imageUrl" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductColor_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ProductColor_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "ProductColor_productId_sortOrder_idx" ON "ProductColor"("productId", "sortOrder");
CREATE UNIQUE INDEX IF NOT EXISTS "ProductColor_productId_name_key" ON "ProductColor"("productId", "name");

COMMIT;
