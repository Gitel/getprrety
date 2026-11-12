const events = require('./events');
const { directBooking } = require('./appointments');
const { dueRows } = require('./generators');
const user = { _id: 'a'.repeat(24), email: 'customer@example.test' };
const appointment = { eventId: 'event1', startsAt: '2026-11-17T12:00Z', endsAt: '2026-11-17T12:30Z', matchedAt: '2026-11-15T12:00Z' };
const order = { orderId: '12345', email: user.email, appointment, paidAt: '2026-11-14T12:00Z' };

test('event hooks retain only stable identifiers and isolate queue failures', async () => {
  const queue = jest.fn(async () => true);
  await events.messageEvent({ _id: 'message1', userId: user._id, body: 'PRIVATE_TEXT' }, queue);
  await events.readingEvent({ _id: 'analysis1', userId: user._id, skinAnalysis: 'PRIVATE_TEXT' }, queue);
  await events.planEvent(user._id, 'analysis1', 'revision1', queue);
  expect(JSON.stringify(queue.mock.calls)).not.toContain('PRIVATE');
  queue.mockRejectedValue(new Error('provider unavailable'));
  await expect(events.messageEvent({}, queue)).resolves.toBe(false);
  await expect(events.planEvent(user._id, 'analysis1', 'revision1', queue)).resolves.toBe(false);
});
test('direct Shopify appointments require matching account email, including at delivery', () => {
  expect(directBooking(order, { ...user, email: 'someone-else@example.test' })).toBeNull();
  const booking = directBooking(order, user);
  expect(booking.status).toBe('confirmed');
  const rows = dueRows({ user, device: { timeZone: 'UTC' }, bookings: [booking] }, new Date('2026-11-16T12:00Z'));
  expect(rows).toEqual([expect.objectContaining({ type: 'booking_reminder_24h', data: { orderId: '12345', startsAt: '2026-11-17T12:00:00.000Z' } })]);
});
test('changed direct appointments notify the matching account without exposing email', async () => {
  const queue = jest.fn(async () => true);
  const userModel = { findOne: () => ({ select() { return this; }, lean: async () => user }) };
  await events.directAppointmentEvent(order, appointment, { queue, userModel, enabled: true });
  expect(queue).toHaveBeenCalledWith(expect.objectContaining({ userId: user._id, type: 'booking_confirmed' }));
  expect(JSON.stringify(queue.mock.calls)).not.toContain(user.email);
  await events.directAppointmentEvent(order, null, { queue, userModel, enabled: true });
  expect(queue.mock.calls[1][0].type).toBe('booking_cancelled');
});
