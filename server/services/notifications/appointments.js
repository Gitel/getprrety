// Direct Shopify consultations live outside Booking and link to the account by
// email. Normalize them only after checking that link; never put the email in push.
function directBooking(order, user) {
  if (!order || !user?.email || order.email.toLowerCase() !== user.email.toLowerCase()) return null;
  return { _id: `shopify:${order.orderId}`, orderId: order.orderId, userId: user._id,
    status: order.appointment ? 'confirmed' : 'cancelled',
    startsAt: order.appointment?.startsAt, endsAt: order.appointment?.endsAt,
    createdAt: order.appointment?.scheduledAt || order.paidAt };
}
module.exports = { directBooking };
