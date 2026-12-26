import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_SALON_PRODUCT_CATEGORIES,
  formatServicePrice,
  getServicePresetsForBusiness,
  getVerticalCopy,
  normalizeBusinessType,
  normalizeServicePriceType,
} from '../src/app/core/models/vertical.model.ts';
import { buildShopProfileShareUrl, buildStoreShareUrl } from '../src/app/core/models/qr.model.ts';

test('resuelve textos contextuales para barbería, salón y unisex', () => {
  assert.equal(normalizeBusinessType('unknown'), 'barbershop');
  assert.equal(normalizeBusinessType('salon'), 'salon');
  assert.equal(normalizeBusinessType('unisex'), 'unisex');

  const barber = getVerticalCopy('barbershop');
  assert.equal(barber.businessNoun, 'Barbería');
  assert.equal(barber.specialistPlural, 'Barberos');
  assert.equal(barber.servicesTitle, 'Mis cortes');

  const salon = getVerticalCopy('salon');
  assert.equal(salon.businessNoun, 'Salón');
  assert.equal(salon.specialistPlural, 'Estilistas');
  assert.equal(salon.servicesTitle, 'Mis servicios');
  assert.equal(salon.stationNoun, 'Estación');

  const unisex = getVerticalCopy('unisex');
  assert.equal(unisex.verticalBadge, 'Salón y Barbería');
  assert.equal(unisex.specialistPlural, 'Equipo');
});

test('formatea precios fijos, desde y a convenir', () => {
  assert.equal(normalizeServicePriceType('bad'), 'fixed');
  assert.equal(formatServicePrice(550, 'fixed'), 'RD$ 550');
  assert.equal(formatServicePrice(2500, 'from'), 'Desde RD$ 2,500');
  assert.equal(formatServicePrice(1500, 'quote'), 'Precio a convenir');
  assert.equal(formatServicePrice(0, 'fixed'), 'Precio a convenir');
});

test('incluye plantillas de salón con duraciones extendidas y categorías', () => {
  const barberPresets = getServicePresetsForBusiness('barbershop');
  const salonPresets = getServicePresetsForBusiness('salon');
  const unisexPresets = getServicePresetsForBusiness('unisex');

  assert.ok(barberPresets.length >= 6);
  assert.ok(salonPresets.some((p) => p.key === 'balayage-mechas' && p.suggestedDuration >= 240));
  assert.ok(salonPresets.every((p) => p.suggestedDuration >= 5 && p.suggestedDuration <= 600));
  assert.equal(unisexPresets.length, barberPresets.length + salonPresets.length);
  assert.ok(DEFAULT_SALON_PRODUCT_CATEGORIES.length >= 4);
});

test('genera enlaces públicos de perfil de local y tienda', () => {
  assert.equal(
    buildShopProfileShareUrl('shop-123'),
    'https://pontejevi.app/client/shop/shop-123'
  );
  assert.equal(
    buildStoreShareUrl('shop 456'),
    'https://pontejevi.app/client/store/shop%20456'
  );
});
