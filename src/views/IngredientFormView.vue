<script setup>
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppLayout from '../components/AppLayout.vue'
import UnsavedChangesDialog from '../components/UnsavedChangesDialog.vue'
import { useUnsavedChanges } from '../composables/useUnsavedChanges.js'
import { request } from '../services/api.js'
import { catalogNotice } from '../services/catalog.js'
import { normalizePrice } from '../shared/product-validation.js'
import { normalizeQuantity } from '../shared/recipe-price.js'
import { handlePriceBeforeInput, handlePriceDeletion, updatePrice } from '../services/product-price-input.js'

const route = useRoute()
const router = useRouter()
const editing = computed(() => route.name === 'ingredient-edit')
const listLocation = computed(() => ({ name: 'ingredients', query: route.query.pagina ? { pagina: route.query.pagina } : {} }))
const form = reactive({ name: '', description: '', measurement_unit_id: '', recipe_measurement_unit_id: '', brand_ids: [], cost_price: '', conversion_factor: '', is_active: true })
const brands = ref([])
const units = ref([])
const unavailableBrands = ref([])
const unavailableUnit = ref(null)
const unavailableRecipeUnit = ref(null)
const brandOptions = computed(() => [...brands.value, ...unavailableBrands.value])
const selectedBrands = computed(() => form.brand_ids.map((id) => brandOptions.value.find((brand) => brand.id === id)).filter(Boolean))
const availableBrands = computed(() => brands.value.filter((brand) => brand.is_active && !form.brand_ids.includes(brand.id)))
const unitOptions = computed(() => unavailableUnit.value ? [...units.value, unavailableUnit.value] : units.value)
const recipeUnitOptions = computed(() => unavailableRecipeUnit.value ? [...units.value, unavailableRecipeUnit.value] : units.value)
const loading = ref(true)
const ready = ref(false)
const submitting = ref(false)
const deleting = ref(false)
const error = ref('')
const validation = reactive({})
const deleteDialog = ref(null)
const deleteError = ref('')
const inactivationDialog = ref(null)
const relatedRecipes = ref([])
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
  Object.assign(form, { name: '', description: '', measurement_unit_id: '', recipe_measurement_unit_id: '', brand_ids: [], cost_price: '', conversion_factor: '', is_active: true })
  try {
    const [brandResult, unitResult, ingredientResult] = await Promise.all([
      request('/api/brands'),
      request('/api/measurement-units'),
      editing.value ? request(`/api/ingredients/${encodeURIComponent(route.params.id)}`) : Promise.resolve(null),
    ])
    // Discard results from an earlier route load after navigation.
    if (version !== loadVersion) return
    brands.value = brandResult.brands
    units.value = unitResult.measurement_units
    unavailableBrands.value = []
    unavailableUnit.value = null
    unavailableRecipeUnit.value = null
    if (ingredientResult) {
      const ingredient = ingredientResult.ingredient
      Object.assign(form, { name: ingredient.name, description: ingredient.description ?? '', is_active: ingredient.is_active,
        cost_price: ingredient.cost_price === null ? '' : ingredient.cost_price.replace('.', ','),
        conversion_factor: ingredient.conversion_factor ?? '', recipe_measurement_unit_id: ingredient.recipe_measurement_unit_id ?? '',
        measurement_unit_id: ingredient.measurement_unit_id, brand_ids: ingredient.brands.map((brand) => brand.id) })
      // Keep linked but unavailable choices visible so users can replace or remove them explicitly.
      unavailableBrands.value = ingredient.brands.filter((brand) => !brands.value.some((option) => option.id === brand.id))
        .map((brand) => ({ ...brand, unavailable: true }))
      if (!units.value.some((option) => option.id === ingredient.measurement_unit_id)) {
        unavailableUnit.value = { id: ingredient.measurement_unit_id, name: ingredient.measurement_unit_name, unavailable: true }
      }
      if (ingredient.recipe_measurement_unit_id && !units.value.some((option) => option.id === ingredient.recipe_measurement_unit_id)) {
        unavailableRecipeUnit.value = { id: ingredient.recipe_measurement_unit_id, name: ingredient.recipe_measurement_unit_name || 'Unidade indisponível', unavailable: true }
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

async function save(confirmInactivation = false) {
  error.value = ''
  Object.keys(validation).forEach((key) => delete validation[key])
  if (!form.name.trim()) validation.name = 'Campo obrigatório'
  if (form.cost_price && !normalizePrice(form.cost_price)) validation.cost_price = 'Informe um valor entre 0,01 e 99999999,99, com até duas casas decimais.'
  if (form.conversion_factor && !normalizeQuantity(form.conversion_factor)) {
    validation.conversion_factor = 'Informe um valor positivo até 999999999,999, com até três casas decimais.'
  }
  if (!form.measurement_unit_id) validation.measurement_unit_id = 'Campo obrigatório'
  else if (!units.value.some((unit) => unit.id === form.measurement_unit_id)) validation.measurement_unit_id = 'Selecione uma unidade de medida disponível.'
  if (form.recipe_measurement_unit_id && !units.value.some((unit) => unit.id === form.recipe_measurement_unit_id)) {
    validation.recipe_measurement_unit_id = 'Selecione uma unidade de medida disponível.'
  }
  if (form.brand_ids.length > 10 || form.brand_ids.some((id) => !brands.value.some((brand) => brand.id === id && brand.is_active))) {
    validation.brand_ids = 'Reative ou remova marcas inativas ou excluídas. Selecione até dez marcas ativas.'
  }
  if (Object.keys(validation).length) return
  submitting.value = true
  try {
    const path = editing.value ? `/api/ingredients/${encodeURIComponent(route.params.id)}` : '/api/ingredients'
    await request(path, { method: editing.value ? 'PUT' : 'POST', body: JSON.stringify({
      ...form, cost_price: form.cost_price || null, conversion_factor: form.conversion_factor || null,
      recipe_measurement_unit_id: form.recipe_measurement_unit_id || null, confirm_inactivation: confirmInactivation,
    }) })
    inactivationDialog.value?.close()
    markSaved()
    submitting.value = false
    catalogNotice.value = editing.value ? 'Ingrediente editado com sucesso.' : 'Ingrediente cadastrado com sucesso.'
    await router.push(listLocation.value)
  } catch (saveError) {
    if (saveError.code === 'confirm_inactivation') {
      // The server returns linked recipes and requires an explicit confirmed retry.
      relatedRecipes.value = saveError.recipes
      inactivationDialog.value?.showModal()
    } else error.value = saveError.message
  } finally {
    submitting.value = false
  }
}

async function openDeleteDialog() {
  deleteError.value = ''
  relatedRecipes.value = []
  deleting.value = true
  try {
    relatedRecipes.value = (await request(`/api/ingredients/${encodeURIComponent(route.params.id)}/recipes`)).recipes
    deleteDialog.value?.showModal()
  } catch (failure) {
    error.value = failure.message
  } finally {
    deleting.value = false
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
    if (deleteFailure.code === 'ingredient_in_use') relatedRecipes.value = deleteFailure.recipes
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
      <form v-if="!loading && ready" class="user-form" novalidate @submit.prevent="save()">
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
          <label for="ingredient-cost-price">Preço de custo do pacote</label>
          <input id="ingredient-cost-price" v-model="form.cost_price" inputmode="numeric" :aria-invalid="!!validation.cost_price" :aria-describedby="validation.cost_price ? 'ingredient-cost-price-error' : undefined" @input="updatePrice(form, 'cost_price', $event.target)" @keydown="handlePriceDeletion" @beforeinput="handlePriceBeforeInput(form, 'cost_price', $event)" />
          <p v-if="validation.cost_price" id="ingredient-cost-price-error" class="field-error">{{ validation.cost_price }}</p>
          <label for="ingredient-unit">Unidade de medida do pacote *</label>
          <select id="ingredient-unit" v-model="form.measurement_unit_id" required :aria-invalid="!!validation.measurement_unit_id" :aria-describedby="validation.measurement_unit_id ? 'ingredient-unit-error' : undefined">
            <option value="">Selecione uma unidade de medida</option>
            <option v-for="unit in unitOptions" :key="unit.id" :value="unit.id" :disabled="unit.unavailable">{{ unit.name }}{{ unit.unavailable ? ' (excluída)' : '' }}</option>
          </select>
          <p v-if="validation.measurement_unit_id" id="ingredient-unit-error" class="field-error">{{ validation.measurement_unit_id }}</p>
          <label for="ingredient-recipe-unit">Unidade de medida na receita</label>
          <select id="ingredient-recipe-unit" v-model="form.recipe_measurement_unit_id" :aria-invalid="!!validation.recipe_measurement_unit_id" :aria-describedby="validation.recipe_measurement_unit_id ? 'ingredient-recipe-unit-error' : undefined">
            <option value="">Selecione uma unidade de medida</option>
            <option v-for="unit in recipeUnitOptions" :key="unit.id" :value="unit.id" :disabled="unit.unavailable">{{ unit.name }}{{ unit.unavailable ? ' (excluída)' : '' }}</option>
          </select>
          <p v-if="validation.recipe_measurement_unit_id" id="ingredient-recipe-unit-error" class="field-error">{{ validation.recipe_measurement_unit_id }}</p>
          <label for="ingredient-conversion-factor">Quantidade no pacote (fator de conversão)</label>
          <input id="ingredient-conversion-factor" v-model.trim="form.conversion_factor" inputmode="decimal" :aria-invalid="!!validation.conversion_factor" aria-describedby="ingredient-conversion-factor-help ingredient-conversion-factor-error" />
          <p id="ingredient-conversion-factor-help" class="product-menus-help">Informe a quantidade total do pacote na unidade usada na receita, com até três casas decimais. Exemplos: 10 kg = 10000 g; uma dúzia = 12 ovos; 1 litro = 1000 ml; meio litro = 0,500 litro.</p>
          <p id="ingredient-conversion-factor-error" class="field-error">{{ validation.conversion_factor }}</p>
          <label class="active-control consent-control" for="ingredient-active">
            <input id="ingredient-active" v-model="form.is_active" type="checkbox" />
            <span>Ativo</span>
          </label>
          <button class="primary-button complete-button" type="submit">{{ submitting ? 'Salvando...' : editing ? 'Concluir edição' : 'Concluir cadastro' }}</button>
          <button v-if="editing" class="delete-user-button" type="button" @click="openDeleteDialog">Deletar ingrediente</button>
        </fieldset>
      </form>
      <dialog v-if="editing && !loading && ready" ref="deleteDialog" class="confirm-dialog" aria-labelledby="delete-ingredient-title" @cancel.prevent="closeDeleteDialog">
        <h2 id="delete-ingredient-title">{{ relatedRecipes.length ? 'Ingrediente em receitas' : 'Confirmar exclusão' }}</h2>
        <template v-if="relatedRecipes.length">
          <p>O ingrediente <strong>{{ form.name }}</strong> não pode ser excluído porque faz parte das receitas:</p>
          <ul><li v-for="recipe in relatedRecipes" :key="recipe.id">{{ recipe.name }}{{ recipe.deleted ? ' (produto excluído)' : '' }}</li></ul>
        </template>
        <template v-else>
          <p>Deseja excluir o ingrediente <strong>{{ form.name }}</strong>? Ele não aparecerá mais na lista.</p>
          <p v-if="dirty()">As alterações não salvas também serão perdidas.</p>
        </template>
        <p v-if="deleteError" class="form-error" role="alert">{{ deleteError }}</p>
        <div class="confirm-dialog-actions">
          <button type="button" class="cancel-button" :disabled="deleting" autofocus @click="closeDeleteDialog">{{ relatedRecipes.length ? 'Fechar' : 'Cancelar' }}</button>
          <button v-if="!relatedRecipes.length" type="button" class="delete-user-button" :disabled="deleting" @click="deleteIngredient">{{ deleting ? 'Excluindo...' : 'Confirmar exclusão' }}</button>
        </div>
      </dialog>
      <dialog v-if="editing && !loading && ready" ref="inactivationDialog" class="confirm-dialog" aria-labelledby="inactivate-ingredient-title">
        <h2 id="inactivate-ingredient-title">Confirmar inativação</h2>
        <p>O ingrediente <strong>{{ form.name }}</strong> faz parte das seguintes receitas:</p>
        <ul><li v-for="recipe in relatedRecipes" :key="recipe.id">{{ recipe.name }}</li></ul>
        <p>Deseja inativá-lo mesmo assim?</p>
        <p v-if="error" class="form-error" role="alert">{{ error }}</p>
        <div class="confirm-dialog-actions">
          <button type="button" class="cancel-button" :disabled="submitting" autofocus @click="inactivationDialog?.close()">Cancelar</button>
          <button type="button" class="delete-user-button" :disabled="submitting" @click="save(true)">Confirmar inativação</button>
        </div>
      </dialog>
      <RouterLink class="back-link" :to="listLocation">← Voltar para ingredientes</RouterLink>
      <UnsavedChangesDialog ref="unsavedDialog" />
    </main>
  </AppLayout>
</template>
