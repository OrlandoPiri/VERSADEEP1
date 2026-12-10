<script lang="ts">
import posthog from 'posthog-js'; // Import the PostHog library
  import { authClient } from '$lib/auth-client';
  import { User, Mail, Lock, Phone, ArrowRight } from 'lucide-svelte';
  import { resolve } from '$app/paths';

  // --- Svelte 5 State ---
  let method = $state<'email' | 'phone'>('phone');
  let name = $state('');
  let email = $state('');
  let phone = $state('');
  let password = $state('');
  let loading = $state(false);
  let errorMessage = $state('');

  async function handleSignup() {
    loading = true;
    errorMessage = '';

    // Clean spaces from the phone number
    const cleanPhone = phone.replace(/\s+/g, '');
    
    // THE TRICK: If phone method, generate a fake email to satisfy your DB's notNull constraint
    const authEmail = method === 'email' ? email : `${cleanPhone}@phone.local`;

    try {
      const { data, error } = await authClient.signUp.email({
        email: authEmail,
        password: password,
        name: name,
        // Because you added this to 'additionalFields' in auth.ts, 
        // Better Auth knows exactly where to save it in your database!
        phoneNumber: method === 'phone' ? cleanPhone : undefined 
      });
if (error) {
        // Fallback to a generic string if error.message is undefined
        errorMessage = error.message || "Ocorreu um erro ao criar a conta."; 
        loading = false;
        return;
      }

     // Identify the newly registered user
if (data?.user?.id) {
  posthog.identify(data.user.id);

  posthog.capture('user_signed_up', {
    signup_method: method
  });
}

// Redirect to home page
window.location.href = "/";

    } catch (err: any) {
      errorMessage = "Erro de conexão ao servidor.";
      loading = false;
    }
  }
  
</script>

<div class="mx-auto max-w-md px-6 py-20">
  <div class="text-center">
    <h1 class="text-3xl font-black tracking-tight text-gray-900">Criar Conta</h1>
    <p class="mt-2 text-sm font-medium text-gray-500">Junte-se à maior rede de promoções em Moçambique.</p>
  </div>

  <div class="mt-8 flex rounded-xl bg-gray-100 p-1">
    <button onclick={() => method = 'phone'} class="flex-1 rounded-lg py-2 text-xs font-bold uppercase tracking-wider transition-all {method === 'phone' ? 'bg-white text-orange-600 shadow-sm' : 'text-gray-500 hover:text-gray-700'}">Telemóvel</button>
    <button onclick={() => method = 'email'} class="flex-1 rounded-lg py-2 text-xs font-bold uppercase tracking-wider transition-all {method === 'email' ? 'bg-white text-orange-600 shadow-sm' : 'text-gray-500 hover:text-gray-700'}">Email</button>
  </div>

  <form onsubmit={(e) => { e.preventDefault(); handleSignup(); }} class="mt-6 space-y-4">
    <div class="space-y-1">
      <label for="name" class="ml-1 text-[10px] font-black uppercase tracking-widest text-gray-400">Nome Completo</label>
      <div class="relative">
        <User class="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
        <input id="name" bind:value={name} type="text" placeholder="Ex: Orlando Macamo" required class="w-full rounded-xl border border-gray-200 bg-white py-3 pl-10 pr-4 text-sm outline-none transition-all focus:border-orange-500 focus:ring-2 focus:ring-orange-200" />
      </div>
    </div>

    {#if method === 'email'}
      <div class="space-y-1">
        <label for="email" class="ml-1 text-[10px] font-black uppercase tracking-widest text-gray-400">Email</label>
        <div class="relative">
          <Mail class="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
          <input id="email" bind:value={email} type="email" placeholder="seu@email.com" required class="w-full rounded-xl border border-gray-200 bg-white py-3 pl-10 pr-4 text-sm outline-none transition-all focus:border-orange-500 focus:ring-2 focus:ring-orange-200" />
        </div>
      </div>
    {:else}
      <div class="space-y-1">
        <label for="phone" class="ml-1 text-[10px] font-black uppercase tracking-widest text-gray-400">Telemóvel</label>
        <div class="relative">
          <Phone class="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
          <input id="phone" bind:value={phone} type="tel" placeholder="84 000 0000" required class="w-full rounded-xl border border-gray-200 bg-white py-3 pl-10 pr-4 text-sm outline-none transition-all focus:border-orange-500 focus:ring-2 focus:ring-orange-200" />
        </div>
      </div>
    {/if}

    <div class="space-y-1">
      <label for="password" class="ml-1 text-[10px] font-black uppercase tracking-widest text-gray-400">Senha</label>
      <div class="relative">
        <Lock class="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
        <input id="password" bind:value={password} type="password" placeholder="••••••••" required class="w-full rounded-xl border border-gray-200 bg-white py-3 pl-10 pr-4 text-sm outline-none transition-all focus:border-orange-500 focus:ring-2 focus:ring-orange-200" />
      </div>
    </div>

    {#if errorMessage}
      <p class="text-center text-xs font-bold text-red-500">{errorMessage}</p>
    {/if}

    <button type="submit" disabled={loading} class="group flex w-full items-center justify-center gap-2 rounded-xl bg-orange-600 py-4 text-sm font-bold text-white transition-all hover:bg-orange-700 active:scale-[0.98] disabled:opacity-50">
      {loading ? 'A processar...' : 'Criar Conta'}
      <ArrowRight size={18} class="transition-transform group-hover:translate-x-1" />
    </button>
  </form>
  <p class="mt-8 text-center text-sm font-medium text-gray-500">
    Ja tem conta? <a href={resolve("/login")} class="font-bold text-orange-600 hover:underline">Entre aqui</a>
  </p>
</div>

