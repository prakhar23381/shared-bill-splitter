import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, api } from './api'
import type { Bill, Share } from './schemas'

export const queryKeys = {
  home: (homeId: string) => ['home', homeId] as const,
  bills: (homeId: string) => ['bills', homeId] as const,
  balances: (homeId: string) => ['balances', homeId] as const,
}

/** Retry only what might succeed next time: 5xx, network errors and timeouts. Never 4xx. */
export function shouldRetry(failureCount: number, error: Error): boolean {
  return error instanceof ApiError && error.isTransient && failureCount < 2
}

export function toApiError(error: unknown): ApiError {
  return error instanceof ApiError ? error : new ApiError(0, 'Something went wrong')
}

export function useHome(homeId: string) {
  return useQuery({ queryKey: queryKeys.home(homeId), queryFn: () => api.getHome(homeId) })
}

export function useBills(homeId: string) {
  return useQuery({ queryKey: queryKeys.bills(homeId), queryFn: () => api.getBills(homeId) })
}

export function useBalances(homeId: string) {
  return useQuery({
    queryKey: queryKeys.balances(homeId),
    queryFn: () => api.getBalances(homeId),
  })
}

export function useAddMember(homeId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (name: string) => api.addMember(homeId, name),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.home(homeId) })
      void queryClient.invalidateQueries({ queryKey: queryKeys.balances(homeId) })
    },
  })
}

export function useCreateBill(homeId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { title: string; totalCents: number }) =>
      api.createBill(homeId, input.title, input.totalCents),
    onSuccess: (bill) => {
      // Show the new bill at once (newest first), then refresh balances from the server.
      queryClient.setQueryData<Bill[]>(queryKeys.bills(homeId), (bills) => [bill, ...(bills ?? [])])
      void queryClient.invalidateQueries({ queryKey: queryKeys.balances(homeId) })
    },
  })
}

/** Puts the server's answer for one share into the cached bills list. */
export function withPaidShare(bills: Bill[] | undefined, billId: string, paid: Share) {
  return bills?.map((bill) =>
    bill.id !== billId
      ? bill
      : { ...bill, shares: bill.shares.map((share) => (share.id === paid.id ? paid : share)) },
  )
}

/**
 * Pays one share. There is no optimistic update: the row stays "unpaid" until the server
 * confirms, which is exactly what the page must show when a payment fails.
 */
export function usePayShare(homeId: string, billId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { shareId: string; idempotencyKey: string }) =>
      api.payShare(billId, input.shareId, input.idempotencyKey),
    // A pay is not retried automatically; the user decides, and the same key is reused.
    retry: false,
    onSuccess: (paid) => {
      queryClient.setQueryData<Bill[]>(queryKeys.bills(homeId), (bills) =>
        withPaidShare(bills, billId, paid),
      )
      void queryClient.invalidateQueries({ queryKey: queryKeys.balances(homeId) })
    },
    onError: (error) => {
      // 404 / 409: our view is out of date (deleted, or someone else paid). Reload it.
      if (error instanceof ApiError && !error.isTransient) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.bills(homeId) })
        void queryClient.invalidateQueries({ queryKey: queryKeys.balances(homeId) })
      }
    },
  })
}
