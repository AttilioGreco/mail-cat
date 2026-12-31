import { useQueries } from '@tanstack/react-query';
import { invoke } from '@tauri-apps/api/core';
import { isValidAddress, parseAddress } from '../lib/addresses';

interface ContactHit {
  all_emails: string[];
}

/** Who, among several recipients, is not in the contacts: a mistyped or wrong
 *  address hides best in a long list. Silent when nobody is, as with an empty
 *  address book. */
export function useUnknownRecipients(addresses: string[], accountId: string): string[] {
  const recipients = addresses
    .filter(isValidAddress)
    .map((address) => ({ address, email: parseAddress(address).email }));

  const results = useQueries({
    queries: recipients.map(({ email }) => ({
      queryKey: ['contact-known', accountId, email.toLowerCase()],
      queryFn: () => invoke<ContactHit[]>('search_contacts', {
        query: email,
        limit: 8,
        requestingAccountId: accountId,
      }),
      staleTime: 5 * 60 * 1000,
      retry: false,
      enabled: recipients.length >= 3,
    })),
  });

  if (recipients.length < 3 || results.some((result) => result.isPending || result.isError)) return [];

  const unknown = recipients.filter(({ email }, i) =>
    !(results[i].data ?? []).some((hit) => hit.all_emails.some((e) => e.toLowerCase() === email.toLowerCase())));
  return unknown.length < recipients.length ? unknown.map(({ address }) => address) : [];
}
