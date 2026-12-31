// Minden kérés a „katering” Workerhez megy; saját tartalma nincs.
export default { fetch: (request, env) => env.KATERING.fetch(request) };
