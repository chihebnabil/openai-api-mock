import { Faker, en, base } from '@faker-js/faker';

/**
 * A private Faker instance. Seeding it never touches the global `faker`
 * export that the host project may be using in its own tests.
 */
export const faker = new Faker({ locale: [en, base] });
