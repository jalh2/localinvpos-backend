const { db, admin } = require('../config')
const { makeItemId } = require('../utils/ids')

const collection = db.collection('products')

const BULK_UPLOAD_FIELDS = [
  { key: 'productName', label: 'Product Name', type: 'string', hint: 'Used to match existing products for updates' },
  { key: 'itemID', label: 'Item ID / SKU', type: 'string' },
  { key: 'category', label: 'Category', type: 'string' },
  { key: 'brand', label: 'Brand', type: 'string' },
  { key: 'productType', label: 'Product Type (retail / wholesale)', type: 'enum' },
  { key: 'quantityInStock', label: 'Quantity in Stock', type: 'number' },
  { key: 'unitCost', label: 'Unit Cost', type: 'number' },
  { key: 'unitCostCurrency', label: 'Unit Cost Currency (LRD / USD)', type: 'enum' },
  { key: 'sellingPrice', label: 'Selling Price (choose currency per item)', type: 'number' },
  { key: 'sellingPriceLRD', label: 'Selling Price (LRD)', type: 'number' },
  { key: 'sellingPriceUSD', label: 'Selling Price (USD)', type: 'number' },
  { key: 'wholesalePrice', label: 'Wholesale Price (choose currency per item)', type: 'number' },
  { key: 'wholesalePriceLRD', label: 'Wholesale Price (LRD)', type: 'number' },
  { key: 'wholesalePriceUSD', label: 'Wholesale Price (USD)', type: 'number' },
  { key: 'restockLevel', label: 'Restock Level', type: 'number' },
  { key: 'warningLimit', label: 'Warning Limit', type: 'number' },
  { key: 'supplier', label: 'Supplier', type: 'string' },
  { key: 'storageLocation', label: 'Storage Location', type: 'string' },
  { key: 'expirationDate', label: 'Expiration Date', type: 'date' },
  { key: 'barcode', label: 'Barcode', type: 'string' },
  { key: 'notes', label: 'Notes', type: 'string' },
  { key: 'image', label: 'Image URL', type: 'string' }
]

const NUMERIC_FIELDS = new Set(BULK_UPLOAD_FIELDS.filter(f => f.type === 'number').map(f => f.key))
const ALLOWED_FIELD_KEYS = new Set(BULK_UPLOAD_FIELDS.map(f => f.key))

const parseNumber = (value) => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  const cleaned = String(value).replace(/[,$\s]|L\$/gi, '').trim()
  if (!cleaned) return null
  const parsed = Number(cleaned)
  return Number.isFinite(parsed) ? parsed : null
}

const parseDateValue = (value) => {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString()
  if (typeof value === 'number' && value > 20000 && value < 80000) {
    // Excel serial date
    const utcDays = Math.floor(value - 25569)
    const date = new Date(utcDays * 86400 * 1000)
    if (!Number.isNaN(date.getTime())) return date.toISOString()
  }
  const str = String(value).trim()
  if (!str) return ''
  const parsed = new Date(str)
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString()
  return str
}

const sanitizeBulkRow = (rawRow = {}, exchangeRate = 197) => {
  const cleaned = {}
  const warnings = []
  const rate = Number(exchangeRate) > 0 ? Number(exchangeRate) : 197

  for (const [key, rawValue] of Object.entries(rawRow)) {
    if (!ALLOWED_FIELD_KEYS.has(key)) continue
    if (rawValue === undefined || rawValue === null) continue
    const strVal = String(rawValue).trim()
    if (strVal === '') continue

    if (NUMERIC_FIELDS.has(key)) {
      const num = parseNumber(rawValue)
      if (num === null) {
        warnings.push(`Invalid number for ${key}: "${strVal}"`)
      } else {
        cleaned[key] = num
      }
    } else if (key === 'productType') {
      cleaned.productType = strVal.toLowerCase().startsWith('w') ? 'wholesale' : 'retail'
    } else if (key === 'unitCostCurrency') {
      cleaned.unitCostCurrency = (strVal.toUpperCase() === 'USD' || strVal === '$') ? 'USD' : 'LRD'
    } else if (key === 'expirationDate') {
      cleaned.expirationDate = parseDateValue(rawValue)
    } else {
      cleaned[key] = strVal
    }
  }

  if (cleaned.sellingPrice !== undefined) {
    const currency = String(rawRow.sellingPriceCurrency || 'LRD').toUpperCase() === 'USD' ? 'USD' : 'LRD'
    const amount = cleaned.sellingPrice
    delete cleaned.sellingPrice
    if (currency === 'USD') {
      cleaned.sellingPriceUSD = Number(amount.toFixed(2))
      cleaned.sellingPriceLRD = Number((amount * rate).toFixed(2))
    } else {
      cleaned.sellingPriceLRD = Number(amount.toFixed(2))
      cleaned.sellingPriceUSD = Number((amount / rate).toFixed(2))
    }
  }

  if (cleaned.wholesalePrice !== undefined) {
    const currency = String(rawRow.wholesalePriceCurrency || 'LRD').toUpperCase() === 'USD' ? 'USD' : 'LRD'
    const amount = cleaned.wholesalePrice
    delete cleaned.wholesalePrice
    if (currency === 'USD') {
      cleaned.wholesalePriceUSD = Number(amount.toFixed(2))
      cleaned.wholesalePriceLRD = Number((amount * rate).toFixed(2))
    } else {
      cleaned.wholesalePriceLRD = Number(amount.toFixed(2))
      cleaned.wholesalePriceUSD = Number((amount / rate).toFixed(2))
    }
  }

  return { cleaned, warnings }
}

const defaults = {
  storeId: '',
  ownerId: '',
  itemID: '',
  productName: '',
  category: '',
  brand: '',
  quantityInStock: 0,
  unitCost: 0,
  unitCostCurrency: 'LRD',
  sellingPriceLRD: 0,
  sellingPriceUSD: 0,
  wholesalePriceLRD: 0,
  wholesalePriceUSD: 0,
  productType: 'retail', // 'retail' or 'wholesale'
  restockLevel: 0,
  warningLimit: 0,
  supplier: '',
  notes: '',
  barcode: '',
  image: '',
  storageLocation: '',
  expirationDate: '',
  createdAt: null,
  updatedAt: null
}

const withId = doc => ({ id: doc.id, ...doc.data() })

const findById = async (id) => {
  const doc = await collection.doc(id).get()
  if (!doc.exists) return null
  return withId(doc)
}

const findByItemID = async (storeId, itemID) => {
  if (!storeId || !itemID) return null
  const snapshot = await collection.where('storeId', '==', storeId).where('itemID', '==', itemID).limit(1).get()
  if (snapshot.empty) return null
  return withId(snapshot.docs[0])
}

const create = async (data) => {
  const now = new Date().toISOString()
  const quantity = Number(data.quantityInStock) || 0
  const docData = {
    ...defaults,
    ...data,
    quantityInStock: quantity,
    unitCost: Number(data.unitCost) || 0,
    unitCostCurrency: data.unitCostCurrency || 'LRD',
    sellingPriceLRD: Number(data.sellingPriceLRD) || 0,
    sellingPriceUSD: Number(data.sellingPriceUSD) || 0,
    wholesalePriceLRD: Number(data.wholesalePriceLRD) || 0,
    wholesalePriceUSD: Number(data.wholesalePriceUSD) || 0,
    productType: data.productType === 'wholesale' ? 'wholesale' : 'retail',
    restockLevel: Number(data.restockLevel) || 0,
    warningLimit: Number(data.warningLimit) || 0,
    createdAt: now,
    updatedAt: now
  }
  const ref = await collection.add(docData)
  return { id: ref.id, ...docData }
}

const update = async (id, data) => {
  await collection.doc(id).update({ ...data, updatedAt: new Date().toISOString() })
  return findById(id)
}

const remove = async (id) => {
  await collection.doc(id).delete()
  return { success: true }
}

const findAll = async ({ storeId, ownerId, lowStock } = {}) => {
  let q = collection
  if (storeId) q = q.where('storeId', '==', storeId)
  if (ownerId) q = q.where('ownerId', '==', ownerId)
  const snapshot = await q.get()
  let products = snapshot.docs.map(withId).sort((a, b) => (a.productName || '').localeCompare(b.productName || ''))
  if (lowStock) products = products.filter(product => Number(product.quantityInStock) <= Number(product.restockLevel))
  return products
}

const adjustQuantity = async (id, delta) => {
  await collection.doc(id).update({ quantityInStock: admin.firestore.FieldValue.increment(Number(delta) || 0), updatedAt: new Date().toISOString() })
  return findById(id)
}

const bulkUpsert = async ({ storeId, ownerId = '', rows = [], exchangeRate = 197 }) => {
  const existing = await findAll({ storeId })
  const byName = new Map()
  for (const product of existing) {
    const key = String(product.productName || '').trim().toLowerCase()
    if (key && !byName.has(key)) {
      byName.set(key, product)
    }
  }

  const now = new Date().toISOString()
  let created = 0
  let updated = 0
  let skipped = 0
  const warnings = []
  const operations = []
  const pendingOpById = new Map()

  rows.forEach((rawRow, index) => {
    const { cleaned, warnings: rowWarnings } = sanitizeBulkRow(rawRow, exchangeRate)
    if (rowWarnings.length > 0) {
      warnings.push(`Row ${index + 1}: ${rowWarnings.join('; ')}`)
    }

    if (Object.keys(cleaned).length === 0) {
      skipped += 1
      return
    }

    const nameKey = cleaned.productName ? cleaned.productName.toLowerCase() : ''
    const matched = nameKey ? byName.get(nameKey) : null

    if (matched) {
      const updateData = { ...cleaned, updatedAt: now }
      const existingOp = pendingOpById.get(matched.id)
      if (existingOp) {
        existingOp.data = { ...existingOp.data, ...updateData }
      } else {
        const op = { type: 'update', id: matched.id, data: updateData }
        operations.push(op)
        pendingOpById.set(matched.id, op)
      }
      byName.set(nameKey, { ...matched, ...updateData })
      updated += 1
    } else {
      const ref = collection.doc()
      const docData = {
        ...defaults,
        ...cleaned,
        itemID: cleaned.itemID || makeItemId('SKU'),
        storeId,
        ownerId: ownerId || '',
        createdAt: now,
        updatedAt: now
      }
      const op = { type: 'create', ref, data: docData }
      operations.push(op)
      pendingOpById.set(ref.id, op)
      if (nameKey) {
        byName.set(nameKey, { id: ref.id, ...docData })
      }
      created += 1
    }
  })

  const BATCH_SIZE = 400
  for (let i = 0; i < operations.length; i += BATCH_SIZE) {
    const batch = db.batch()
    const chunk = operations.slice(i, i + BATCH_SIZE)
    for (const op of chunk) {
      if (op.type === 'update') {
        batch.update(collection.doc(op.id), op.data)
      } else {
        batch.set(op.ref, op.data)
      }
    }
    await batch.commit()
  }

  return {
    total: rows.length,
    created,
    updated,
    skipped,
    warnings
  }
}

const bulkDelete = async ({ storeId, productIds = [], deleteAll = false }) => {
  if (!storeId) return { deleted: 0 }

  let idsToDelete = []
  if (deleteAll) {
    const existing = await findAll({ storeId })
    idsToDelete = existing.map(p => p.id)
  } else {
    const requested = [...new Set((Array.isArray(productIds) ? productIds : []).filter(Boolean))]
    if (requested.length === 0) return { deleted: 0 }
    const existing = await findAll({ storeId })
    const validIds = new Set(existing.map(p => p.id))
    idsToDelete = requested.filter(id => validIds.has(id))
  }

  const BATCH_SIZE = 400
  for (let i = 0; i < idsToDelete.length; i += BATCH_SIZE) {
    const batch = db.batch()
    const chunk = idsToDelete.slice(i, i + BATCH_SIZE)
    for (const id of chunk) {
      batch.delete(collection.doc(id))
    }
    await batch.commit()
  }

  return { deleted: idsToDelete.length }
}

module.exports = {
  collection,
  defaults,
  BULK_UPLOAD_FIELDS,
  findById,
  findByItemID,
  create,
  update,
  remove,
  findAll,
  adjustQuantity,
  bulkUpsert,
  bulkDelete
}
