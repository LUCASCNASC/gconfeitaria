<script setup>
defineProps({
  preview: { type: String, default: '' },
  error: { type: String, default: '' },
  validationError: { type: String, default: '' },
  reading: { type: Boolean, default: false },
})

defineEmits(['select', 'dismiss', 'remove', 'preview-error'])
</script>

<template>
  <label for="product-photo">Foto do produto</label>
  <input id="product-photo" type="file" accept=".jpeg,.jpg,.png,image/jpeg,image/png" :aria-invalid="!!(error || validationError)" aria-describedby="product-photo-help product-photo-error" @change="$emit('select', $event)" />
  <p id="product-photo-help" class="product-menus-help">Uma foto em JPEG, JPG ou PNG, de até 3 MiB.</p>
  <p v-if="reading" role="status">Carregando foto...</p>
  <p id="product-photo-error" class="field-error" role="alert">{{ error || validationError }}</p>
  <button v-if="error" type="button" class="photo-error-dismiss" @click="$emit('dismiss')">Descartar seleção inválida</button>
  <div v-if="preview" class="product-photo-preview">
    <img :src="preview" alt="Foto do produto" @error="$emit('preview-error')" />
    <button type="button" class="cancel-button" @click="$emit('remove')">Remover foto</button>
  </div>
</template>
