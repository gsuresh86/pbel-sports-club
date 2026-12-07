'use client';

import { messaging } from './firebase';
import { getToken, onMessage } from 'firebase/messaging';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from './firebase';
import { User } from '@/types';

// VAPID key - You should get this from Firebase Console > Project Settings > Cloud Messaging
// For now, using a placeholder - you'll need to replace this with your actual VAPID key
const VAPID_KEY = process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY || '';

function notificationErrorCode(error: unknown): string {
  return error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
}

/** Push setup can fail without affecting sign-in. These are not app bugs. */
function isOptionalNotificationFailure(error: unknown): boolean {
  const code = notificationErrorCode(error);
  return (
    code === 'installations/app-offline' ||
    code === 'installations/request-failed' ||
    code === 'messaging/failed-service-worker-registration' ||
    code === 'messaging/token-subscribe-failed' ||
    code === 'messaging/token-unsubscribe-failed'
  );
}

async function readFcmToken(
  registration: ServiceWorkerRegistration | undefined,
): Promise<string | null> {
  if (!messaging) return null;

  const tokenOptions: { vapidKey?: string; serviceWorkerRegistration?: ServiceWorkerRegistration } = {};
  if (VAPID_KEY.trim() !== '') tokenOptions.vapidKey = VAPID_KEY;
  if (registration) tokenOptions.serviceWorkerRegistration = registration;

  const token = await getToken(messaging, tokenOptions);
  if (!token) {
    console.warn('No FCM token available. Configure Web Push certificates in Firebase Console.');
    return null;
  }
  return token;
}

/**
 * Request notification permission and get FCM token.
 * Returns null when push is unavailable. Never throws.
 */
export async function requestNotificationPermission(): Promise<string | null> {
  if (!messaging) {
    console.warn('Firebase Messaging is not available');
    return null;
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    console.warn('Skipping push setup: browser is offline');
    return null;
  }

  try {
    let registration: ServiceWorkerRegistration | undefined;
    if ('serviceWorker' in navigator) {
      registration = await navigator.serviceWorker.ready;
    }

    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      console.warn('Notification permission denied:', permission);
      return null;
    }

    try {
      return await readFcmToken(registration);
    } catch (error) {
      if (!isOptionalNotificationFailure(error)) throw error;
      console.warn('Push token unavailable, retrying once:', notificationErrorCode(error));
      await new Promise((resolve) => setTimeout(resolve, 1500));
      if (navigator.onLine === false) return null;
      return await readFcmToken(registration);
    }
  } catch (error) {
    if (isOptionalNotificationFailure(error)) {
      console.warn('Push notifications skipped:', notificationErrorCode(error));
    } else {
      console.warn('Error requesting notification permission:', error);
    }
    return null;
  }
}

/**
 * Save FCM token to user document
 */
export async function saveFCMToken(userId: string, token: string): Promise<void> {
  try {
    const userRef = doc(db, 'users', userId);
    await updateDoc(userRef, {
      fcmToken: token,
      fcmTokenUpdatedAt: new Date(),
    });
    console.log('FCM token saved for user:', userId);
  } catch (error) {
    console.warn('Error saving FCM token:', error);
  }
}

/**
 * Initialize notifications for a user
 */
export async function initializeNotifications(user: User): Promise<void> {
  if (typeof window === 'undefined') return;
  
  try {
    // Check if service worker is supported
    if (!('serviceWorker' in navigator)) {
      console.warn('Service Workers are not supported in this browser');
      return;
    }

    // Check if notifications are supported
    if (!('Notification' in window)) {
      console.warn('Notifications are not supported in this browser');
      return;
    }

    // Register service worker
    try {
      const registration = await navigator.serviceWorker.register('/firebase-messaging-sw.js', {
        scope: '/'
      });
      console.log('Service Worker registered successfully:', registration.scope);
      
      // Wait for service worker to be ready
      await navigator.serviceWorker.ready;
      console.log('Service Worker is ready');
    } catch (error) {
      console.warn('Service Worker registration failed:', error);
      return;
    }

    // Request permission and get token
    const token = await requestNotificationPermission();
    
    if (token && user.id) {
      // Save token to user document
      await saveFCMToken(user.id, token);
      
      // Listen for foreground messages
      if (messaging) {
        onMessage(messaging, (payload) => {
          console.log('Message received in foreground:', payload);
          
          // Show notification if permission is granted
          if (Notification.permission === 'granted') {
            const notificationTitle = payload.notification?.title || 'Tournament Update';
            const notificationOptions = {
              body: payload.notification?.body || 'You have a new notification',
              icon: '/logo.png',
              badge: '/logo.png',
              tag: payload.data?.type || 'notification',
              data: payload.data,
            };
            
            new Notification(notificationTitle, notificationOptions);
          }
        });
      }
    }
  } catch (error) {
    console.warn('Error initializing notifications:', error);
  }
}

/**
 * Check if notifications are supported
 */
export function isNotificationSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return 'Notification' in window && 'serviceWorker' in navigator;
}

/**
 * Check if notification permission is granted
 */
export function hasNotificationPermission(): boolean {
  if (typeof window === 'undefined') return false;
  return Notification.permission === 'granted';
}

