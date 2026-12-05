import { createContext, useContext } from 'react'
import type { TourStep } from './tourSteps'

export const TOUR_STORAGE_PREFIX = 'ila_tour_completed_v1:'

export function getTourStorageKey(userId: string): string {
  return `${TOUR_STORAGE_PREFIX}${userId}`
}

export type TourContextValue = {
  isOpen: boolean
  stepIndex: number
  totalSteps: number
  currentStep: TourStep
  startTour: () => void
  nextStep: () => void
  prevStep: () => void
  skipTour: () => void
}

export const TourContext = createContext<TourContextValue | null>(null)

export function useTour(): TourContextValue {
  const ctx = useContext(TourContext)
  if (!ctx) {
    throw new Error('useTour harus dipakai di dalam TourProvider')
  }
  return ctx
}
