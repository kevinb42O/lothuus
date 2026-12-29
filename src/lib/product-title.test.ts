import test from 'node:test';
import assert from 'node:assert/strict';
import { photoDescription, shortProductTitle } from './product-title';

test('compact public names retain sets and models', () => {
  assert.equal(shortProductTitle('G014 - Vintage set van 4 – Model 12'), 'set van 4 – Model 12');
});

test('generated image names replace codes without changing handwritten descriptions', () => {
  for (const raw of ['12', 'Productfoto 2', 'IMG_3094.jpg', '4ac32fca-1240-7690-bbca-eccc7678d351']) {
    assert.equal(photoDescription(raw, 'Vintage REINER datumstempel', 1, 3), 'REINER datumstempel, foto 2 van 3');
  }
  assert.equal(photoDescription('Onderzijde met merkteken', 'Schaal', 2, 4), 'Onderzijde met merkteken');
});
