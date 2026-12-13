// The device's position, for "Locate me" (bus widget) and journeys from "My position" (itinerary). Used only
// on the device, when the user asks: never stored or sent (onboarding privacy text).
import * as Location from 'expo-location';

/** Current position: a recent fix if there is one (fast), else a fresh one. Stops are a few hundred metres apart. */
export async function currentPosition(): Promise<[number, number]> {
  const pos =
    (await Location.getLastKnownPositionAsync({ maxAge: 60_000, requiredAccuracy: 100 })) ??
    (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }));
  return [pos.coords.latitude, pos.coords.longitude];
}

/** Asks for the permission if needed, then the position; null when the user refuses. */
export async function requestPosition(): Promise<[number, number] | null> {
  const permission = await Location.requestForegroundPermissionsAsync();
  return permission.granted ? currentPosition() : null;
}
