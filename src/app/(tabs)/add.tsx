import { Redirect } from 'expo-router';

// Placeholder route behind the central "+" tab button, which opens /transaction instead.
export default function Add() {
  return <Redirect href="/transaction" />;
}
