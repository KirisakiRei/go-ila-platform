import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { accountFlowApi } from '@/lib/auth-api'
import { TourContext, getTourStorageKey, type TourContextValue } from './tourContext'
import { buildTourSteps } from './tourSteps'
import { TourOverlay } from './TourOverlay'

function isTourCompletedLocally(userId: string): boolean {
  try {
    return localStorage.getItem(getTourStorageKey(userId)) === '1'
  } catch {
    return false
  }
}

function markTourCompletedLocally(userId: string): void {
  try {
    localStorage.setItem(getTourStorageKey(userId), '1')
  } catch {
    // Abaikan jika storage tidak tersedia (private mode ketat).
  }
}

type TourProviderProps = {
  userId: string
  userTier?: string
  children: ReactNode
}

export function TourProvider({ userId, userTier, children }: TourProviderProps) {
  const navigate = useNavigate()
  const location = useLocation()
  const [isOpen, setIsOpen] = useState(false)
  const [stepIndex, setStepIndex] = useState(0)
  const autoTriggeredRef = useRef(false)
  const steps = useMemo(() => buildTourSteps(userTier), [userTier])

  const { data: onboarding } = useQuery({
    queryKey: ['me', 'onboarding'],
    queryFn: accountFlowApi.onboarding,
    staleTime: 60 * 1000,
  })

  const goToStep = useCallback(
    (index: number) => {
      const clamped = Math.max(0, Math.min(steps.length - 1, index))
      const step = steps[clamped]
      setStepIndex(clamped)
      if (step && location.pathname !== step.route) {
        navigate(step.route)
      }
    },
    [location.pathname, navigate, steps],
  )

  const startTour = useCallback(() => {
    setIsOpen(true)
    goToStep(0)
  }, [goToStep])

  const skipTour = useCallback(() => {
    markTourCompletedLocally(userId)
    setIsOpen(false)
  }, [userId])

  const nextStep = useCallback(() => {
    if (stepIndex >= steps.length - 1) {
      markTourCompletedLocally(userId)
      setIsOpen(false)
      return
    }
    goToStep(stepIndex + 1)
  }, [goToStep, stepIndex, steps.length, userId])

  const prevStep = useCallback(() => {
    if (stepIndex <= 0) return
    goToStep(stepIndex - 1)
  }, [goToStep, stepIndex])

  // Auto-mulai 1 kali untuk user baru (onboarding belum selesai & belum pernah skip/selesai).
  // Tunda sebentar dan pastikan tidak ada dialog blocking (seperti LegalReconsentGate) yang terbuka.
  useEffect(() => {
    if (autoTriggeredRef.current) return
    if (!onboarding || onboarding.done) return
    if (isTourCompletedLocally(userId)) {
      autoTriggeredRef.current = true
      return
    }

    const timer = window.setTimeout(() => {
      if (autoTriggeredRef.current) return
      const activeDialog = document.querySelector('[role="dialog"][aria-modal="true"]')
      if (activeDialog) return
      autoTriggeredRef.current = true
      setIsOpen(true)
      setStepIndex(0)
      const firstStep = steps[0]
      if (firstStep && location.pathname !== firstStep.route) {
        navigate(firstStep.route)
      }
    }, 700)

    return () => window.clearTimeout(timer)
  }, [location.pathname, navigate, onboarding, steps, userId])

  const currentStep = steps[stepIndex] ?? steps[0]!

  const value = useMemo<TourContextValue>(
    () => ({
      isOpen,
      stepIndex,
      totalSteps: steps.length,
      currentStep,
      startTour,
      nextStep,
      prevStep,
      skipTour,
    }),
    [currentStep, isOpen, nextStep, prevStep, skipTour, startTour, stepIndex, steps.length],
  )

  return (
    <TourContext.Provider value={value}>
      {children}
      <TourOverlay
        open={isOpen}
        step={currentStep}
        stepIndex={stepIndex}
        totalSteps={steps.length}
        onNext={nextStep}
        onPrev={prevStep}
        onSkip={skipTour}
      />
    </TourContext.Provider>
  )
}
