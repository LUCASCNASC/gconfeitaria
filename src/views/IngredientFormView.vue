<script setup>
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppLayout from '../components/AppLayout.vue'
import UnsavedChangesDialog from '../components/UnsavedChangesDialog.vue'
import { useUnsavedChanges } from '../composables/useUnsavedChanges.js'
import { request } from '../services/api.js'
import { catalogNotice } from '../services/catalog.js'

const route = useRoute()
const router = useRouter()
const editing = computed(() => route.name === 'ingredient-edit')
const listLocation = computed(() => ({ name: 'ingredients', query: route.query.pagina ? { pagina: route.query.pagina } : {} }))
const form = reactive({ name: '', description: '', measurement_unit_id: '', brand_ids: [], is_active: true })
const brands = ref([])
const units = ref([])
const unavailableBrands = ref([])
const unavailableUnit = ref(null)
const brandOptions = computed(() => [...brands.value, ...unavailableBrands.value])
const selectedBrands = computed(() => form.brand_ids.map((id) => brandOptions.value.find((brand) => brand.id === id)).filter(Boolean))
const availableBrands = computed(() => brands.value.filter((brand) => !form.brand_ids.includes(brand.id)))
const unitOptions = computed(() => unavailableUnit.value ? [...units.value, unavailableUnit.value] : units.value)
const loading = ref(true)
const ready = ref(false)
const submitting = ref(false)
const deleting = ref(false)
const error = ref('')
const validation = reactive({})
const deleteDialog = ref(null)
const deleteError = ref('')
let loadVersion = 0

const { dialog: unsavedDialog, markSaved, dirty } = useUnsavedChanges(() => JSON.stringify(form), {
  isBusy: () => submitting.value || deleting.value,
  onBusy: () => { error.value = 'Aguarde a conclusão da operação.' },
})

async function load() {
  const version = ++loadVersion
  loading.value = true
  ready.value = false
  error.value = ''
  Object.keys(validation).forEach((key) => delete validation[key])
  Object.assign(form, { name: '', description: '', measurement_unit_id: '', brand_ids: [], is_active: true })
  try {
    const [brandResult, unitResult, ingredientResult] = await Promise.all([
      request('/api/brands'),
      request('/api/measurement-units'),
      editing.value ? request(`/api/ingredients/${encodeURIComponent(route.params.id)}`) : Promise.resolve(null),
    ])
    if (version !== loadVersion) return
    brands.value = brandResult.brands
    units.value = unitResult.measurement_units
    unavailableBrands.value = []
    unavailableUnit.value = null
    if (ingredientResult) {
      const ingredient = ingredientResult.ingredient
      Object.assign(form, { name: ingredient.name, description: ingredient.description ?? '', is_active: ingredient.is_active,
        measurement_unit_id: ingredient.measurement_unit_id, brand_ids: ingredient.brands.map((brand) => brand.id) })
      unavailableBrands.value = ingredient.brands.filter((brand) => !brands.value.some((option) => option.id === brand.id))
        .map((brand) => ({ ...brand, unavailable: true }))
      if (!units.value.some((option) => option.id === ingredient.measurement_unit_id)) {
        unavailableUnit.value = { id: ingredient.measurement_unit_id, name: ingredient.measurement_unit_name, unavailable: true }
      }
    }
    markSaved()
    ready.value = true
  } catch (loadError) {
    if (version === loadVersion) error.value = loadError.message
  } finally {
    if (version === loadVersion) loading.value = false
  }
}

function addBrand(event) {
  const id = event.target.value
  if (form.brand_ids.length < 10 && availableBrands.value.some((brand) => brand.id === id)) form.brand_ids.push(id)
  event.target.value = ''
}

async function save() {
  error.value = ''
  Object.keys(validation).forEach((key) => delete validation[key])
  if (!form.name.trim()) validation.name = 'Campo obrigatório'
  if (!form.measurement_unit_id) validation.measurement_unit_id = 'Campo obrigatório'
  else if (!units.value.some((unit) => unit.id === form.measurement_unit_id)) validation.measurement_unit_id = 'Selecione uma unidade de medida disponível.'
  if (form.brand_ids.length > 10 || form.brand_ids.some((id) => !brands.value.some((brand) => brand.id === id))) {
    validation.brand_ids = 'Selecione até dez marcas disponíveis.'
  }
  if (Object.keys(validation).length) return
  submitting.value = true
  try {
    const path = editing.value ? `/api/ingredients/${encodeURIComponent(route.params.id)}` : '/api/ingredients'
    await request(path, { method: editing.value ? 'PUT' : 'POST', body: JSON.stringify(form) })
    markSaved()
    submitting.value = false
    catalogNotice.value = editing.value ? 'Ingrediente editado com sucesso.' : 'Ingrediente cadastrado com sucesso.'
    await router.push(listLocation.value)
  } catch (saveError) {
    error.value = saveError.message
  } finally {
    submitting.value = false
  }
}

function closeDeleteDialog() {
  if (!deleting.value) deleteDialog.value?.close()
}

async function deleteIngredient() {
  deleteError.value = ''
  deleting.value = true
  try {
    await request(`/api/ingredients/${encodeURIComponent(route.params.id)}`, { method: 'DELETE' })
    deleteDialog.value?.close()
    markSaved()
    deleting.value = false
    catalogNotice.value = 'Ingrediente excluído com sucesso.'
    await router.push(listLocation.value)
  } catch (deleteFailure) {
    deleteError.value = deleteFailure.message
  } finally {
    deleting.value = false
  }
}

watch(() => [route.name, route.params.id], load, { immediate: true })
onBeforeUnmount(() => { loadVersion++ })
</script>

<template>
  <AppLayout>
    <main class="dashboard-main">
      <p class="eyebrow">GERENCIAMENTO DE INGREDIENTES</p>
      <h1>{{ editing ? 'Editar ingrediente' : 'Cadastrar ingrediente' }}</h1>
      <p class="subtitle">{{ editing ? 'Atualize os dados do ingrediente.' : 'Preencha os dados para adicionar um novo ingrediente.' }}</p>
      <p v-if="loading" role="status">Carregando ingrediente...</p>
      <p v-if="error" class="form-error" role="alert">{{ error }}</p>
      <button v-if="error && !ready && !loading" class="retry-button" type="button" @click="load">Tentar novamente</button>
      <form v-if="!loading && ready" class="user-form" novalidate @submit.prevent="save">
        <fieldset class="user-form-fields" :disabled="submitting || deleting">
          <label for="ingredient-name">Nome *</label>
          <input id="ingredient-name" v-model="form.name" maxlength="150" required :aria-invalid="!!validation.name" :aria-describedby="validation.name ? 'ingredient-name-error' : undefined" />
          <p v-if="validation.name" id="ingredient-name-error" class="field-error">{{ validation.name }}</p>
          <label for="ingredient-description">Descrição</label>
          <textarea id="ingredient-description" v-model="form.description" class="catalog-description" rows="3"></textarea>
          <label for="ingredient-brands">Marcas</label>
          <select id="ingredient-brands" :disabled="form.brand_ids.length >= 10 || !availableBrands.length" :aria-invalid="!!validation.brand_ids" :aria-describedby="validation.brand_ids ? 'ingredient-brands-help ingredient-brands-error' : 'ingredient-brands-help'" @change="addBrand">
            <option value="">{{ form.brand_ids.length >= 10 ? 'Limite de dez marcas atingido' : availableBrands.length ? 'Selecione uma marca para adicionar' : 'Nenhuma marca disponível' }}</option>
            <option v-for="brand in availableBrands" :key="brand.id" :value="brand.id">{{ brand.name }}{{ brand.is_active ? '' : ' (inativa)' }}</option>
          </select>
          <p id="ingredient-brands-help" class="product-menus-help">Selecione até dez marcas (opcional).</p>
          <ul v-if="selectedBrands.length" class="selected-product-menus" aria-label="Marcas selecionadas">
            <li v-for="brand in selectedBrands" :key="brand.id">
              <span>{{ brand.name }}{{ brand.unavailable ? ' (excluída)' : brand.is_active ? '' : ' (inativa)' }}</span>
              <button type="button" :aria-label="`Remover ${brand.name}`" @click="form.brand_ids = form.brand_ids.filter((id) => id !== brand.id)">×</button>
            </li>
          </ul>
          <p v-if="validation.brand_ids" id="ingredient-brands-error" class="field-error">{{ validation.brand_ids }}</p>
          <label for="ingredient-unit">Unidade de medida *</label>
          <select id="ingredient-unit" v-model="form.measurement_unit_id" required :aria-invalid="!!validation.measurement_unit_id" :aria-describedby="validation.measurement_unit_id ? 'ingredient-unit-error' : undefined">
            <option value="">Selecione uma unidade de medida</option>
            <option v-for="unit in unitOptions" :key="unit.id" :value="unit.id" :disabled="unit.unavailable">{{ unit.name }}{{ unit.unavailable ? ' (excluída)' : '' }}</option>
          </select>
          <p v-if="validation.measurement_unit_id" id="ingredient-unit-error" class="field-error">{{ validation.measurement_unit_id }}</p>
          <label class="active-control consent-control" for="ingredient-active">
            <input id="ingredient-active" v-model="form.is_active" type="checkbox" />
            <span>Ativo</span>
          </label>
          <button class="primary-button complete-button" type="submit">{{ submitting ? 'Salvando...' : editing ? 'Concluir edição' : 'Concluir cadastro' }}</button>
          <button v-if="editing" class="delete-user-button" type="button" @click="deleteError = ''; deleteDialog?.showModal()">Deletar ingrediente</button>
        </fieldset>
      </form>
      <dialog v-if="editing && !loading && ready" ref="deleteDialog" class="confirm-dialog" aria-labelledby="delete-ingredient-title" @cancel.prevent="closeDeleteDialog">
        <h2 id="delete-ingredient-title">Confirmar exclusão</h2>
        <p>Deseja excluir o ingrediente <strong>{{ form.name }}</strong>? Ele não aparecerá mais na lista.</p>
        <p v-if="dirty()">As alterações não salvas também serão perdidas.</p>
        <p v-if="deleteError" class="form-error" role="alert">{{ deleteError }}</p>
        <div class="confirm-dialog-actions">
          <button type="button" class="cancel-button" :disabled="deleting" autofocus @click="closeDeleteDialog">Cancelar</button>
          <button type="button" class="delete-user-button" :disabled="deleting" @click="deleteIngredient">{{ deleting ? 'Excluindo...' : 'Confirmar exclusão' }}</button>
        </div>
      </dialog>
      <RouterLink class="back-link" :to="listLocation">← Voltar para ingredientes</RouterLink>
      <UnsavedChangesDialog ref="unsavedDialog" />
    </main>
  </AppLayout>
</template>
