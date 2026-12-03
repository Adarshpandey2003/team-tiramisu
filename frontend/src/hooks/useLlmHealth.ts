import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getHealth, getLlmHealth, queryKeys, setLlmProvider, type LlmProviderName } from '../api/client'

/** Active LLM provider badge data (`LlmHealth`), refreshed every 60 s. */
export function useLlmHealth() {
  return useQuery({
    queryKey: queryKeys.llmHealth,
    queryFn: ({ signal }) => getLlmHealth(false, signal),
    refetchInterval: 60_000,
    staleTime: 30_000,
    retry: false,
  })
}

/** Runtime LLM switch (P1 live A/B). On success the badge query is updated in place. */
export function useSetLlmProvider() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (provider: LlmProviderName) => setLlmProvider(provider),
    onSuccess: (health) => qc.setQueryData(queryKeys.llmHealth, health),
  })
}

/** Backend liveness (`GET /api/health`), polled every 15 s. `isError` => backend down. */
export function useApiHealth() {
  return useQuery({
    queryKey: queryKeys.health,
    queryFn: ({ signal }) => getHealth(signal),
    refetchInterval: 15_000,
    retry: false,
  })
}
