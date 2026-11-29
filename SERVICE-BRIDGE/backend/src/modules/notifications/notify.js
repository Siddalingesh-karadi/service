import { Notification } from './notification.model.js';
import { User } from '../users/user.model.js';
import { getIO } from '../../sockets/io.js';
import { sendPushNotification } from './push.js';

// Never throws: a failed notification must not break the booking or payment that triggered it
export async function notify(userId, { type, title, body, link }) {
  try {
    const n = await Notification.create({ userId, type, title, body, link });
    getIO()?.to(`user:${userId}`).emit('notification', n);
    void sendPushNotification(n);
  } catch (e) {
    console.error('notify failed:', e.message);
  }
}

export async function notifyAdmins(payload) {
  try {
    const admins = await User.find({ role: 'admin', status: 'active' }).select('_id');
    await Promise.all(admins.map((admin) => notify(admin._id, payload)));
  } catch (e) {
    console.error('admin notification failed:', e.message);
  }
}
