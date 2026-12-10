<script lang="ts">
import posthog from 'posthog-js';
  import { authClient } from '$lib/auth-client';
  import { Mail, Lock, Phone, LogIn } from 'lucide-svelte';
  import { resolve } from '$app/paths';

  // --- Svelte 5 Runes ---
  let method = $state<'email' | 'phone'>('phone');
  let identifier = $state(''); // Acts as both email OR phone
  let password = $state('');
  let loading = $state(false);
  let errorMessage = $state('');

  async function handleLogin() {
    loading = true;
    errorMessage = '';

    // Clean any spaces the user typed in
    const cleanId = identifier.replace(/\s+/g, '');
    
    // If they selected phone, reconstruct the "Ghost Email" we used in signup
    const authEmail = method === 'email' ? cleanId : `${cleanId}@phone.local`;

    try {
      // Use the standard signIn.email method for both!
      const { data, error } = await authClient.signIn.email({
        email: authEmail,
        password: password
      });

      if (error) {
        errorMessage = "Credenciais inválidas.";
        loading = false;
        return;
      }

  // Identify the returning user
if (data?.user?.id) {
  posthog.identify(data.user.id);

  posthog.capture('user_logged_in', {
    login_method: method
  });
}

// Redirect to home page
window.location.href = "/";

    } catch (err) {
      errorMessage = "Falha na ligação ao servidor.";
      loading = false;
    }
  }
</script>

<div class="mx-auto max-w-md px-6 py-24">
  <div class="text-center">
    <h1 class="text-3xl font-black tracking-tight text-gray-900">Fazer Login</h1>
    <p class="mt-2 text-sm font-medium text-gray-500">Entre para estar gerir as suas promoções em tempo real.</p>
  </div>

  <div class="mt-10 flex border-b border-gray-100 text-[11px] font-black uppercase tracking-[0.2em]">
    <button onclick={() => method = 'phone'} class="px-6 pb-3 transition-all {method === 'phone' ? 'border-b-2 border-orange-600 text-orange-600' : 'text-gray-400'}">Telemóvel</button>
    <button onclick={() => method = 'email'} class="px-6 pb-3 transition-all {method === 'email' ? 'border-b-2 border-orange-600 text-orange-600' : 'text-gray-400'}">Email</button>
  </div>

  <form onsubmit={(e) => { e.preventDefault(); handleLogin(); }} class="mt-8 space-y-5">
    <div class="space-y-1">
      <label for="identifier" class="ml-1 text-[10px] font-black uppercase tracking-widest text-gray-400">{method === 'email' ? 'Email' : 'Número de Telemóvel'}</label>
      <div class="relative">
        {#if method === 'email'}
          <Mail class="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
        {:else}
          <Phone class="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
        {/if}
        <input id="identifier" bind:value={identifier} type={method === 'email' ? 'email' : 'tel'} required class="w-full rounded-xl border border-gray-200 bg-gray-50 py-3 pl-10 pr-4 text-sm outline-none transition-all focus:bg-white focus:ring-2 focus:ring-orange-200" />
      </div>
    </div>
 
    <div class="space-y-1">
      <div class="flex items-center justify-between px-1">
        <label for="password" class="text-[10px] font-black uppercase tracking-widest text-gray-400">Senha</label>
        <a href={"/reset"} class="text-[10px] font-bold text-orange-600 hover:underline">Esqueceu?</a>
      </div>
      <div class="relative">
        <Lock class="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
        <input id="password" bind:value={password} type="password" required class="w-full rounded-xl border border-gray-200 bg-gray-50 py-3 pl-10 pr-4 text-sm outline-none transition-all focus:bg-white focus:ring-2 focus:ring-orange-200" />
      </div>
    </div>

    {#if errorMessage}
      <p class="text-center text-xs font-bold text-red-500">{errorMessage}</p>
    {/if}

    <button type="submit" disabled={loading} class="group flex w-full items-center justify-center gap-2 rounded-xl bg-orange-600 py-4 text-sm font-bold text-white transition-all hover:bg-orange-700 active:scale-[0.98] disabled:opacity-50">
      {loading ? 'A autenticar...' : 'Entrar '}
      <LogIn size={18} class="transition-transform group-hover:translate-x-1" />
    </button>
  </form>

  <p class="mt-8 text-center text-sm font-medium text-gray-500">
    Não tem conta? <a href={resolve("/signup")} class="font-bold text-orange-600 hover:underline">Registe-se aqui</a>
  </p>
</div>

