import { test, expect } from '@playwright/test';

async function loginViaUi(page, email, password) {
  await page.goto('/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

test.describe('Steps 8 & 9 — Support Hub, Staff Workspace & Refunds', () => {
  test('(a) normal ticket displays canonical fields to customer and appears in staff queue', async ({ browser }) => {
    const custCtx = await browser.newContext();
    const staffCtx = await browser.newContext();
    const custPage = await custCtx.newPage();
    const staffPage = await staffCtx.newPage();

    try {
      await loginViaUi(custPage, 'siddharth.joshi@gmail.com', 'Demo@1234');
      await custPage.waitForURL('/');

      await custPage.goto('/support');
      const subject = `Promo code check ${Date.now()}`;
      await custPage.getByLabel('Subject *').fill(subject);
      await custPage
        .getByLabel('Description *')
        .fill('My promo discount code WELCOME20 did not apply during booking checkout.');
      await custPage.getByRole('button', { name: /Submit support ticket/i }).click();

      const statusBanner = custPage.getByRole('status');
      await expect(statusBanner).toBeVisible();
      await expect(statusBanner).toContainText(/ST-\d+/);
      await expect(statusBanner).toContainText(/Auto_Routed|Manual_Triage/);
      await expect(statusBanner).toContainText(/P1-CRITICAL|P2-HIGH|P3-MEDIUM|P4-LOW/);
      await expect(custPage.getByText('View in Staff Workspace Queue')).toHaveCount(0);

      // Staff auto-redirects to /support/dashboard and searches/sees the ticket
      await loginViaUi(staffPage, 'sayali.kulkarni@smarttheater.in', 'Staff@1234');
      await staffPage.waitForURL('/support/dashboard');
      const searchBox = staffPage.getByPlaceholder('Search ref, subject, text...');
      await searchBox.fill(subject);
      await searchBox.press('Enter');
      await expect(staffPage.getByText(subject).first()).toBeVisible({ timeout: 10_000 });
    } finally {
      await custCtx.close();
      await staffCtx.close();
    }
  });

  test('(b) safety ticket alerts customer, pushes live via WebSocket to staff, staff acknowledges & resolves, customer sees update', async ({
    browser,
  }) => {
    const custCtx = await browser.newContext();
    const staffCtx = await browser.newContext();
    const custPage = await custCtx.newPage();
    const staffPage = await staffCtx.newPage();

    try {
      // 1. Staff logs in first and connects WebSocket on /support/dashboard
      await loginViaUi(staffPage, 'sayali.kulkarni@smarttheater.in', 'Staff@1234');
      await staffPage.waitForURL('/support/dashboard');
      await expect(staffPage.getByTestId('ws-status-indicator')).toContainText('Live', { timeout: 10_000 });

      // 2. Customer submits safety-critical ticket
      await loginViaUi(custPage, 'siddharth.joshi@gmail.com', 'Demo@1234');
      await custPage.waitForURL('/');
      await custPage.goto('/support');

      const safetySubject = `AC vent smoke ${Date.now()}`;
      await custPage.getByLabel('Subject *').fill(safetySubject);
      await custPage
        .getByLabel('Description *')
        .fill('smoke coming from the AC vent in Screen 2');
      await custPage.getByRole('button', { name: /Submit support ticket/i }).click();

      const urgentAlert = custPage.getByRole('alert');
      await expect(urgentAlert).toBeVisible();
      await expect(urgentAlert).toContainText('Reported as urgent - duty staff have been alerted');
      await expect(urgentAlert).toContainText('Escalated');
      await expect(urgentAlert).toContainText('P1-CRITICAL');

      // Extract created reference (e.g. ST-1058)
      const alertText = await urgentAlert.textContent();
      const refMatch = alertText?.match(/ST-\d+/);
      expect(refMatch).not.toBeNull();
      const ticketRef = refMatch[0];

      // 3. Staff receives live WebSocket notification without reloading
      await expect(staffPage.getByText(safetySubject).first()).toBeVisible({ timeout: 10_000 });
      await expect(staffPage.getByRole('alert')).toContainText(ticketRef);

      // Select ticket -> Acknowledge -> Resolve
      await staffPage.getByText(safetySubject).first().click();
      await staffPage.getByRole('button', { name: /Acknowledge Escalated Incident/i }).click();
      await expect(staffPage.getByRole('status')).toContainText(/Escalated incident acknowledged/i);

      const staffReply = 'Duty technician isolated the Screen 2 vent unit and cleared the smoke.';
      await staffPage.getByLabel(/Resolution response to customer/i).fill(staffReply);
      await staffPage.getByRole('button', { name: /Resolve Ticket/i }).click();
      await expect(staffPage.getByRole('status')).toContainText('Ticket resolved.');

      // 4. Customer refreshes history and verifies Resolved + staff_response
      await custPage.getByRole('button', { name: 'Refresh' }).click();
      await custPage.getByRole('button', { name: new RegExp(safetySubject) }).click();
      const drawer = custPage.getByRole('dialog', { name: 'Ticket details' });
      await expect(drawer).toBeVisible();
      await expect(drawer).toContainText('Resolved');
      await expect(drawer).toContainText(staffReply);
    } finally {
      await custCtx.close();
      await staffCtx.close();
    }
  });

  test('(c) Customer is refused on /support/dashboard, /staff/tickets and /staff/refunds', async ({ page }) => {
    await loginViaUi(page, 'siddharth.joshi@gmail.com', 'Demo@1234');
    await page.waitForURL('/');

    await page.goto('/support/dashboard');
    await expect(page.getByText('403 · Access Denied')).toBeVisible();

    await page.goto('/staff/tickets');
    await expect(page.getByText('403 · Access Denied')).toBeVisible();

    await page.goto('/staff/refunds');
    await expect(page.getByText('403 · Access Denied')).toBeVisible();
  });

  test('(d) staff approves a refund request created by a customer cancellation (MOCK_PAYMENTS=true)', async ({
    browser,
    request,
  }) => {
    const custCtx = await browser.newContext();
    const staffCtx = await browser.newContext();
    const custPage = await custCtx.newPage();
    const staffPage = await staffCtx.newPage();

    try {
      // Seed a paid confirmed booking via MOCK_PAYMENTS=true backend on port 8100
      const apiBase = 'http://127.0.0.1:8100/api';
      const loginRes = await request.post(`${apiBase}/auth/login`, {
        data: { email: 'siddharth.joshi@gmail.com', password: 'Demo@1234' },
      });
      const { access_token: custTok } = await loginRes.json();
      const headers = { Authorization: `Bearer ${custTok}` };

      const movies = await (await request.get(`${apiBase}/movies`)).json();
      const shows = await (await request.get(`${apiBase}/movies/${movies[0].id}/shows`)).json();
      const targetShow = shows[shows.length - 1];
      const seats = await (await request.get(`${apiBase}/shows/${targetShow.id}/seats`)).json();
      const avail = seats.find((s) => s.status === 'Available');
      expect(avail).toBeTruthy();

      const lockRes = await request.post(`${apiBase}/shows/${targetShow.id}/seat-locks`, {
        headers,
        data: { seat_ids: [avail.id] },
      });
      expect(lockRes.ok()).toBeTruthy();

      const bkRes = await request.post(`${apiBase}/bookings`, {
        headers,
        data: {
          show_id: targetShow.id,
          seat_ids: [avail.id],
          contact_email: 'siddharth.joshi@gmail.com',
          contact_mobile: '+919876543210',
        },
      });
      const booking = await bkRes.json();
      expect(bkRes.status()).toBe(201);

      const mockPayRes = await request.post(`${apiBase}/bookings/${booking.id}/mock-pay`, {
        headers,
        data: { outcome: 'success' },
      });
      expect(mockPayRes.ok()).toBeTruthy();

      // Customer cancels booking in UI -> creates Pending RefundRequest
      await loginViaUi(custPage, 'siddharth.joshi@gmail.com', 'Demo@1234');
      await custPage.waitForURL('/');
      await custPage.goto('/my-bookings');
      await expect(custPage.getByText(booking.reference)).toBeVisible({ timeout: 10_000 });

      // Click Cancel booking for this booking card
      const card = custPage.locator('.card', { hasText: booking.reference });
      await card.getByRole('button', { name: 'Cancel booking' }).click();
      await custPage.getByRole('button', { name: 'Confirm cancellation' }).click();

      await expect(custPage.getByRole('status')).toContainText(/pending staff approval/i);

      // Staff logs in -> auto-redirects to /support/dashboard -> inspects Bookings & Payments -> switches to Refund Requests -> approves
      await loginViaUi(staffPage, 'sayali.kulkarni@smarttheater.in', 'Staff@1234');
      await staffPage.waitForURL('/support/dashboard');
      await staffPage.getByRole('button', { name: 'Bookings & Payments' }).click();
      await expect(staffPage.getByText(booking.reference).first()).toBeVisible({ timeout: 10_000 });

      await staffPage.getByRole('button', { name: 'Refund Requests' }).click();
      const refundCard = staffPage.locator('.card', { hasText: booking.reference });
      await expect(refundCard).toBeVisible({ timeout: 10_000 });
      await refundCard.getByPlaceholder('Review note (optional)').fill('Verified cancellation via E2E');
      await refundCard.getByRole('button', { name: 'Approve' }).click();

      await expect(staffPage.getByRole('status')).toContainText(/approved/i);

      // Customer reloads /my-bookings and verifies Approved status
      await custPage.reload();
      await custPage.getByRole('button', { name: /Cancelled/i }).click();
      await expect(custPage.locator('.card', { hasText: booking.reference })).toContainText('Refund approved');
    } finally {
      await custCtx.close();
      await staffCtx.close();
    }
  });

  test('(e) seat map shows only Available, Selected, Booked legend and checkout hides Redis countdown', async ({
    page,
    request,
  }) => {
    const movies = await (await request.get('http://127.0.0.1:8100/api/movies')).json();
    const shows = await (await request.get(`http://127.0.0.1:8100/api/movies/${movies[0].id}/shows`)).json();
    const showId = shows[shows.length - 1].id;

    await loginViaUi(page, 'siddharth.joshi@gmail.com', 'Demo@1234');
    await page.waitForURL('/');

    await page.goto(`/booking/seats/${showId}`);
    await expect(page.getByText('Available', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Selected', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Booked', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Locked_Temporary')).toHaveCount(0);
    await expect(page.getByText('Booking_Pending')).toHaveCount(0);
    await expect(page.getByText('Maintenance_Blocked')).toHaveCount(0);

    const firstAvailSeat = page.locator('button[data-seat-status="Available"]').first();
    await firstAvailSeat.click();
    await page.getByRole('button', { name: /Continue to payment/i }).click();
    await page.waitForURL('/booking/checkout');

    await expect(page.getByText(/Seats held for/i)).toHaveCount(0);

    // Release hold by clicking Change seats
    await page.getByRole('button', { name: /Change seats/i }).click();
    await page.waitForURL(`/booking/seats/${showId}`);
  });
});

