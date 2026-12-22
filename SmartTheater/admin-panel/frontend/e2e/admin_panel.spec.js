import { test, expect } from '@playwright/test';

async function adminLogin(page, email, password) {
  await page.goto('/login');
  await page.getByLabel('Administrator Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in to Admin Panel' }).click();
}

test.describe('SmartTheater Admin Panel — RBAC & All 12 Modules', () => {
  test('enforces strict Administrator-only RBAC on login', async ({ page }) => {
    await adminLogin(page, 'siddharth.joshi@gmail.com', 'Demo@1234');
    await expect(page.getByRole('alert')).toContainText('Administrator role required');

    await adminLogin(page, 'sayali.kulkarni@smarttheater.in', 'Staff@1234');
    await expect(page.getByRole('alert')).toContainText('Administrator role required');
  });

  test('Administrator navigates all 12 modules and persists changes to shared PostgreSQL DB', async ({ page }) => {
    await adminLogin(page, 'prajakta.deshmukh@smarttheater.in', 'Admin@1234');
    await page.waitForURL('/');

    // 1. Dashboard & Analytics
    await expect(page.getByRole('heading', { name: 'Dashboard & Analytics' })).toBeVisible();
    await expect(page.getByText('CONFIRMED BOOKINGS')).toBeVisible();
    await expect(page.getByText('SVM Triage Classifier & Feedback')).toBeVisible();

    // 2. Staff Management
    await page.getByRole('link', { name: 'Staff Management' }).click();
    await page.waitForURL('/staff');
    await expect(page.getByText('Sayali Kulkarni')).toBeVisible();

    // 3. Movie Management
    await page.getByRole('link', { name: 'Movie Management' }).click();
    await page.waitForURL('/movies');
    await expect(page.getByText('Avengers: Endgame')).toBeVisible();

    // 4. Screens & Seats
    await page.getByRole('link', { name: 'Screens & Seats' }).click();
    await page.waitForURL('/screens');
    await expect(page.getByText('Physical Seat Layout Editor')).toBeVisible();
    const firstSeatBtn = page.locator('button[title*="click to change type"]').first();
    await expect(firstSeatBtn).toBeVisible();

    // 5. Show Management
    await page.getByRole('link', { name: 'Show Management' }).click();
    await page.waitForURL('/shows');
    await expect(page.getByRole('heading', { name: 'Show Management' })).toBeVisible();

    // 6. Pricing Management
    await page.getByRole('link', { name: 'Pricing Management' }).click();
    await page.waitForURL('/pricing');
    await expect(page.getByRole('heading', { name: 'Pricing Management' })).toBeVisible();

    // 7. Bookings & Payments
    await page.getByRole('link', { name: 'Bookings & Payments' }).click();
    await page.waitForURL('/bookings');
    await expect(page.getByRole('heading', { name: 'Booking & Payment Management' })).toBeVisible();
    await page.getByRole('button', { name: 'Payment Transactions' }).click();
    await expect(page.getByText('Gateway Order / Payment ID')).toBeVisible();

    // 8. Refund Management
    await page.getByRole('link', { name: 'Refund Management' }).click();
    await page.waitForURL('/refunds');
    await expect(page.getByRole('heading', { name: 'Refund Management' })).toBeVisible();

    // 9. Discounts & Coupons — create and disable a coupon
    await page.getByRole('link', { name: 'Discounts & Coupons' }).click();
    await page.waitForURL('/discounts');
    const code = `ADM${Date.now().toString().slice(-6)}`;
    await page.getByRole('button', { name: 'Create Coupon' }).click();
    await page.getByLabel('Promo Code *').fill(code);
    await page.getByRole('button', { name: 'Save Coupon' }).click();
    await expect(page.getByText(code, { exact: true })).toBeVisible();

    // 10. Customer Management — inspect Siddharth Joshi
    await page.getByRole('link', { name: 'Customer Management' }).click();
    await page.waitForURL('/customers');
    await expect(page.getByText('Siddharth Joshi')).toBeVisible();
    const arjunRow = page.locator('tr', { hasText: 'Siddharth Joshi' });
    await arjunRow.getByRole('button', { name: 'Inspect' }).click();
    await expect(page.getByRole('dialog', { name: 'Customer 360 detail' })).toBeVisible();
    await page.getByRole('button', { name: 'Close customer drawer' }).click();

    // 11. Support Tickets Management
    await page.getByRole('link', { name: 'Support Tickets' }).click();
    await page.waitForURL('/tickets');
    await expect(page.getByRole('heading', { name: 'Support Ticket Management' })).toBeVisible();
    await expect(page.getByText('Live', { exact: true })).toBeVisible({ timeout: 10_000 });

    // 12. Activity Logs — verify newly created discount code was audited
    await page.getByRole('link', { name: 'Activity Logs' }).click();
    await page.waitForURL('/activity-logs');
    await expect(page.getByText(`Created discount code ${code}`)).toBeVisible();
  });
});
