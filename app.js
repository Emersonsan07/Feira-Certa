let marketData = [];
let groupedProducts = {};
let currentChart = null;

// Notas fiscais com mais de este número de meses serão ignoradas nos cálculos
// de frequência e ciclo de consumo (mas mantidas no histórico de preços).
const DATA_CUTOFF_MONTHS = 5;

// Helper: Cor por Categoria
function getColorClassForCategory(cat) {
    if (!cat) return 'outros';
    const c = cat.toLowerCase();
    if (c.includes('hortifruti')) return 'hortifruti';
    if (c.includes('açougue') || c.includes('acougue') || c.includes('carne')) return 'acougue';
    if (c.includes('limpeza')) return 'limpeza';
    if (c.includes('higiene')) return 'higiene';
    if (c.includes('laticínios') || c.includes('laticinios') || c.includes('frio')) return 'laticinios';
    if (c.includes('mercearia')) return 'mercearia';
    if (c.includes('bebida')) return 'bebidas';
    if (c.includes('doce') || c.includes('snack')) return 'doces';
    if (c.includes('padaria')) return 'padaria';
    if (c.includes('utilidad') || c.includes('pet')) return 'utilidades';
    return 'outros';
}

// Cart State
// Structure: { "ProductName": { price: 10.50, qty: 1 } }
let shoppingCart = JSON.parse(localStorage.getItem('feiraCertaShoppingCart')) || {};
let activeCategory = 'Todas';
let itemOverrides = JSON.parse(localStorage.getItem('feiraCertaOverrides')) || {};
let dirtyOverrides = false;
Object.keys(itemOverrides).forEach(k => {
    if (itemOverrides[k] && itemOverrides[k].customName !== undefined) {
        delete itemOverrides[k].customName;
        dirtyOverrides = true;
    }
});
if (dirtyOverrides) {
    localStorage.setItem('feiraCertaOverrides', JSON.stringify(itemOverrides));
}
let excludedItems = JSON.parse(localStorage.getItem('feiraCertaExcludedItems')) || [];
let productAliases = JSON.parse(localStorage.getItem('feiraCertaAliases')) || {};

function saveCartToStorage() {
    localStorage.setItem('feiraCertaShoppingCart', JSON.stringify(shoppingCart));
}

const productsGrid = document.getElementById('productsGrid');
const searchInput = document.getElementById('searchInput');
const statusMessage = document.getElementById('statusMessage');
const searchBarWrapper = document.getElementById('searchBarWrapper');

document.addEventListener('DOMContentLoaded', () => {
    // Attempt to load CSV automatically
    loadCSVFile('resultado_feira.csv');

    // Setup input file listener
    const fileInput = document.getElementById('fileInput');
    const importBtn = document.getElementById('importBtn');

    if (importBtn) {
        importBtn.addEventListener('click', (e) => {
            e.preventDefault();
            fileInput.click();
        });
    }

    fileInput.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (file) {
            Papa.parse(file, {
                header: true,
                skipEmptyLines: true,
                delimiter: ";",
                complete: function (results) {
                    const isFirstLoad = marketData.length === 0;
                    processData(results.data, isFirstLoad);
                    if (typeof replenishEstoqueFromLatestInvoice === 'function') {
                        replenishEstoqueFromLatestInvoice(results.data);
                    }
                    setStatus(`✅ Arquivo "${file.name}" carregado com sucesso.`);
                    fileInput.value = '';
                }
            });
        }
    });

    searchInput.addEventListener('input', () => {
        renderProducts(searchInput.value);
    });

    setupNfcModalEvents();
    document.getElementById('closeModal').addEventListener('click', closeModal);

    const closeEditModalBtn = document.getElementById('closeEditModal');
    if (closeEditModalBtn) {
        closeEditModalBtn.addEventListener('click', () => {
            document.getElementById('editModal').classList.remove('active');
        });
    }

    // Back to Top Button Logic
    const backToTopBtn = document.getElementById('backToTopBtn');
    if (backToTopBtn) {
        window.addEventListener('scroll', () => {
            if (window.scrollY > 300) {
                backToTopBtn.classList.add('visible');
            } else {
                backToTopBtn.classList.remove('visible');
            }
        });

        backToTopBtn.addEventListener('click', () => {
            window.scrollTo({
                top: 0,
                behavior: 'smooth'
            });
            // Fechar o carrinho tbm, caso o usuário chame isso de "recolher o menu"
            const cartModal = document.getElementById('cartModal');
            if (cartModal && cartModal.classList.contains('active')) {
                cartModal.classList.remove('active');
                document.body.style.overflow = '';
            }
        });
    }

    // Backup/Restore Configs Events
    const exportBackupBtn = document.getElementById('exportBackupBtn');
    const importBackupBtn = document.getElementById('importBackupBtn');
    const backupFile = document.getElementById('backupFileInput');

    // Dropdown Toggles (Configurações)
    const mobileConfigBtn = document.getElementById('mobileConfigBtn');
    const configGroup = document.getElementById('configGroup');
    if (mobileConfigBtn && configGroup) {
        mobileConfigBtn.addEventListener('click', (e) => {
            e.preventDefault();
            configGroup.classList.toggle('open');
        });

        // Esconder menu se clicar fora (no celular)
        document.addEventListener('click', (e) => {
            if (!mobileConfigBtn.contains(e.target) && !configGroup.contains(e.target)) {
                configGroup.classList.remove('open');
            }
        });
    }

    if (exportBackupBtn) {
        exportBackupBtn.addEventListener('click', (e) => {
            e.preventDefault();
            const bundle = {
                version: 2,
                exportedAt: new Date().toISOString(),
                overrides: itemOverrides,
                aliases: productAliases,
                excluded: excludedItems,
                estoque: JSON.parse(localStorage.getItem('feiraCertaEstoque') || '[]'),
                userPurchases: JSON.parse(localStorage.getItem('feiraCertaUserPurchases') || '[]'),
                shoppingCart: shoppingCart,
                budget: localStorage.getItem('feiraCertaPlannerBudget') || '',
                marketData: marketData || []
            };
            const blob = new Blob([JSON.stringify(bundle)], { type: "application/json" });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            const date = new Date().toISOString().slice(0, 10);
            a.download = `feira_certa_pacote_${date}.json`;
            a.click();
            URL.revokeObjectURL(url);
            setStatus("📱 Pacote completo exportado! Abra este arquivo no celular para sincronizar tudo.");
            if (configGroup) configGroup.classList.remove('open');
        });
    }

    if (importBackupBtn) {
        importBackupBtn.addEventListener('click', (e) => {
            e.preventDefault();
            backupFile.click();
        });
    }

    if (backupFile) {
        backupFile.addEventListener('change', (e) => {
            const file = e.target.files[0];
            if (file) {
                const reader = new FileReader();
                reader.onload = (evt) => {
                    try {
                        const jsonObj = JSON.parse(evt.target.result);
                        if (jsonObj && jsonObj.version === 2) {
                            if (jsonObj.overrides) {
                                itemOverrides = { ...itemOverrides, ...jsonObj.overrides };
                                localStorage.setItem('feiraCertaOverrides', JSON.stringify(itemOverrides));
                            }
                            if (jsonObj.aliases) {
                                productAliases = { ...productAliases, ...jsonObj.aliases };
                                saveAliasesToStorage();
                            }
                            if (Array.isArray(jsonObj.excluded)) {
                                excludedItems = [...new Set([...excludedItems, ...jsonObj.excluded])];
                                localStorage.setItem('feiraCertaExcludedItems', JSON.stringify(excludedItems));
                            }
                            if (Array.isArray(jsonObj.estoque)) {
                                estoqueItems = jsonObj.estoque;
                                localStorage.setItem('feiraCertaEstoque', JSON.stringify(estoqueItems));
                            }
                            if (Array.isArray(jsonObj.userPurchases)) {
                                localStorage.setItem('feiraCertaUserPurchases', JSON.stringify(jsonObj.userPurchases));
                            }
                            if (jsonObj.shoppingCart) {
                                shoppingCart = jsonObj.shoppingCart;
                                saveCartToStorage();
                            }
                            if (jsonObj.budget) {
                                localStorage.setItem('feiraCertaPlannerBudget', jsonObj.budget);
                            }
                            const dataToLoad = Array.isArray(jsonObj.marketData) && jsonObj.marketData.length > 0 ? jsonObj.marketData : marketData;
                            processData(dataToLoad, true);
                            updateCartUI();
                            if (typeof renderEstoque === 'function') renderEstoque();
                            setStatus("📱 Pacote sincronizado com sucesso (dados, sinônimos, estoque e lista)!");
                        } else {
                            // Mesclar edicoes pra não perder as do celular/PC qdo restaurar (v1)
                            itemOverrides = { ...itemOverrides, ...jsonObj };
                            Object.keys(itemOverrides).forEach(k => {
                                if (itemOverrides[k] && itemOverrides[k].customName !== undefined) {
                                    delete itemOverrides[k].customName;
                                }
                            });
                            localStorage.setItem('feiraCertaOverrides', JSON.stringify(itemOverrides));
                            processData(marketData, true);
                            setStatus("Backup restaurado com sucesso!");
                        }
                    } catch (err) {
                        setStatus("Arquivo de backup .json inválido ou corrompido.", true);
                    }
                    backupFile.value = '';
                };
                reader.readAsText(file);
            }
        });
    }

    const openCartBtn = document.getElementById('openCartBtn');
    const navFazerFeiraBtn = document.getElementById('navFazerFeiraBtn');
    const clearCartBtn = document.getElementById('clearCartBtn');
    const shareWhatsAppBtn = document.getElementById('shareWhatsAppBtn');

    if (openCartBtn) {
        openCartBtn.addEventListener('click', (e) => {
            e.preventDefault();
            showView('feira');
        });
    }

    if (navFazerFeiraBtn) {
        navFazerFeiraBtn.addEventListener('click', (e) => {
            e.preventDefault();
            showView('feira');
        });
    }

    if (clearCartBtn) {
        clearCartBtn.addEventListener('click', () => {
            shoppingCart = {};
            updateCartUI();
            if (typeof renderProducts === 'function' && document.getElementById('searchInput')) {
                renderProducts(document.getElementById('searchInput').value);
            }
        });
    }

    if (shareWhatsAppBtn) {
        shareWhatsAppBtn.addEventListener('click', shareViaWhatsApp);
    }

    const smartListBtn = document.getElementById('smartListBtn');
    if (smartListBtn) smartListBtn.addEventListener('click', generateSmartList);

    const expiringListBtn = document.getElementById('expiringListBtn');
    if (expiringListBtn) expiringListBtn.addEventListener('click', generateExpiringList);

    const cartBudgetInput = document.getElementById('cartBudgetInput');
    if (cartBudgetInput) cartBudgetInput.addEventListener('input', updateCartUI);

    const navDashboardBtn = document.getElementById('navDashboardBtn');
    const navProductsBtn = document.getElementById('navProductsBtn');
    const navCompareBtn = document.getElementById('navCompareBtn');
    const dashboardView = document.getElementById('dashboardView');
    const productsView = document.getElementById('productsView');
    const compareView = document.getElementById('compareView');
    const feiraView = document.getElementById('feiraView');

    // Quick action buttons no dashboard
    const quickSmartListBtn = document.getElementById('quickSmartListBtn');
    const quickExpiringBtn = document.getElementById('quickExpiringBtn');
    if (quickSmartListBtn) quickSmartListBtn.addEventListener('click', () => { showView('feira'); generateSmartList(); });
    if (quickExpiringBtn) quickExpiringBtn.addEventListener('click', () => { showView('feira'); generateExpiringList(); });
    const quickCompareBtn = document.getElementById('quickCompareBtn');
    if (quickCompareBtn) quickCompareBtn.addEventListener('click', () => {
        showView('compare');
        const execSection = document.getElementById('compareExecutiveSummary');
        if (execSection) {
            setTimeout(() => execSection.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
        }
    });

    function showView(view) {
        const isDash = view === 'dashboard';
        const isProd = view === 'products';
        const isComp = view === 'compare';
        const isFeira = view === 'feira' || view === 'cart';

        if (dashboardView) dashboardView.style.display = isDash ? 'block' : 'none';
        if (productsView) productsView.style.display = isProd ? 'block' : 'none';
        if (compareView) compareView.style.display = isComp ? 'block' : 'none';
        const plannerView = document.getElementById('plannerView');
        if (plannerView) plannerView.style.display = 'none';
        if (feiraView) feiraView.style.display = isFeira ? 'block' : 'none';

        if (searchBarWrapper) searchBarWrapper.style.display = isProd ? 'block' : 'none';

        if (navDashboardBtn) navDashboardBtn.classList.toggle('active', isDash);
        if (navProductsBtn) navProductsBtn.classList.toggle('active', isProd);
        if (navCompareBtn) navCompareBtn.classList.toggle('active', isComp);
        if (openCartBtn) openCartBtn.classList.toggle('active', isFeira);
        if (navFazerFeiraBtn) navFazerFeiraBtn.classList.toggle('active', isFeira);

        if (isComp) updateCompareView();
        if (isFeira) updateCartUI();
    }

    if (navDashboardBtn && navProductsBtn) {
        navDashboardBtn.addEventListener('click', (e) => { e.preventDefault(); showView('dashboard'); });
        navProductsBtn.addEventListener('click', (e) => { e.preventDefault(); showView('products'); });
        if (navCompareBtn) navCompareBtn.addEventListener('click', (e) => { e.preventDefault(); showView('compare'); });
        showView('dashboard');
    }

    // Toggle de Modos dentro da Feira (Montar Lista vs No Mercado)
    const modePlanningBtn = document.getElementById('modePlanningBtn');
    const modeMarketBtn = document.getElementById('modeMarketBtn');
    const feiraMarketBanner = document.getElementById('feiraMarketBanner');

    if (modePlanningBtn && modeMarketBtn) {
        modePlanningBtn.addEventListener('click', () => {
            modePlanningBtn.classList.add('active');
            modeMarketBtn.classList.remove('active');
            if (feiraMarketBanner) feiraMarketBanner.style.display = 'none';
            updateCartUI();
        });

        modeMarketBtn.addEventListener('click', () => {
            modeMarketBtn.classList.add('active');
            modePlanningBtn.classList.remove('active');
            if (feiraMarketBanner) feiraMarketBanner.style.display = 'flex';
            if (typeof openFazerFeira === 'function') openFazerFeira();
        });
    }

    // Atualiza hint dos botões de acordo com o dia
    updateQuickActionHints();

    const adjustToBudgetBtn = document.getElementById('adjustToBudgetBtn');
    if (adjustToBudgetBtn) {
        adjustToBudgetBtn.addEventListener('click', () => {
            adjustCartToBudget();
        });
    }

    const manageExcludedBtn = document.getElementById('manageExcludedBtn');
    if (manageExcludedBtn) {
        manageExcludedBtn.addEventListener('click', (e) => {
            e.preventDefault();
            renderExcludedItems();
            document.getElementById('excludedModal').classList.add('active');
            const configGroup = document.getElementById('configGroup');
            if (configGroup) configGroup.classList.remove('open');
        });
    }

    const closeExcludedModal = document.getElementById('closeExcludedModal');
    if (closeExcludedModal) {
        closeExcludedModal.addEventListener('click', () => {
            document.getElementById('excludedModal').classList.remove('active');
        });
    }

    const restoreAllExcludedBtn = document.getElementById('restoreAllExcludedBtn');
    if (restoreAllExcludedBtn) {
        restoreAllExcludedBtn.addEventListener('click', restoreAllProducts);
    }

    const openSynonymsBtn = document.getElementById('openSynonymsBtn');
    const openSynonymsMenuBtn = document.getElementById('openSynonymsMenuBtn');
    const closeSynonymsModal = document.getElementById('closeSynonymsModal');
    const btnMergeSynonymManual = document.getElementById('btnMergeSynonymManual');

    if (openSynonymsBtn) openSynonymsBtn.addEventListener('click', openSynonymsModal);
    if (openSynonymsMenuBtn) {
        openSynonymsMenuBtn.addEventListener('click', (e) => {
            e.preventDefault();
            if (configGroup) configGroup.classList.remove('open');
            openSynonymsModal();
        });
    }
    if (closeSynonymsModal) {
        closeSynonymsModal.addEventListener('click', () => {
            document.getElementById('synonymsModal').classList.remove('active');
        });
    }
    if (btnMergeSynonymManual) {
        btnMergeSynonymManual.addEventListener('click', () => {
            const src = document.getElementById('synonymSourceSelect')?.value;
            const tgt = document.getElementById('synonymTargetSelect')?.value;
            if (!src || !tgt || src === tgt) {
                setStatus('Selecione dois produtos diferentes para mesclar.', true);
                return;
            }
            mergeProductSynonym(src, tgt);
        });
    }

    // Ouvintes para os controles de Comparativo
    const compMonthA = document.getElementById('compareMonthA');
    const compMonthB = document.getElementById('compareMonthB');
    const compCatFilter = document.getElementById('compareCategoryFilter');
    const compPriceFilter = document.getElementById('comparePriceChangeFilter');

    if (compMonthA) compMonthA.addEventListener('change', updateCompareView);
    if (compMonthB) compMonthB.addEventListener('change', updateCompareView);
    if (compCatFilter) compCatFilter.addEventListener('change', renderCompareItems);
    if (compPriceFilter) compPriceFilter.addEventListener('change', renderCompareItems);
});

function openCartAndRun(fn) {
    const cartModal = document.getElementById('cartModal');
    cartModal.classList.add('active');
    document.body.style.overflow = 'hidden';
    fn();
}

function updateQuickActionHints() {
    const day = new Date().getDate();
    const hintEl = document.getElementById('smartListHint');
    const subtitleEl = document.getElementById('quickActionsSubtitle');
    const periodBadge = document.getElementById('cartPeriodBadge');
    let period, hint;
    if (day <= 10) {
        period = 'Primeira semana';
        hint = 'Lista completa para a feira mensal';
    } else if (day >= 21) {
        period = 'Última semana';
        hint = 'Lista completa para a feira mensal';
    } else {
        period = 'Meio do mês';
        hint = 'Itens pendentes da feira mensal';
    }
    if (hintEl) hintEl.textContent = hint;
    if (subtitleEl) subtitleEl.textContent = period;
    if (periodBadge) periodBadge.textContent = period;
}

function setStatus(msg, isError = false) {
    statusMessage.style.display = 'block';
    statusMessage.textContent = msg;
    statusMessage.style.color = isError ? '#ef4444' : '#60a5fa';
    statusMessage.style.borderColor = isError ? '#ef4444' : '#60a5fa';
    statusMessage.style.background = isError ? 'rgba(239, 68, 68, 0.1)' : 'rgba(59, 130, 246, 0.1)';

    if (!isError) {
        setTimeout(() => { statusMessage.style.display = 'none'; }, 4000);
    }
}

function loadCSVFile(filename) {
    fetch(filename)
        .then(response => {
            if (!response.ok) throw new Error("Não foi possível carregar automaticamente. Por favor, use o botão 'Carregar CSV'.");
            return response.text();
        })
        .then(csvText => {
            Papa.parse(csvText, {
                header: true,
                skipEmptyLines: true,
                delimiter: ";",
                complete: function (results) {
                    processData(results.data, true); // replace for the first one
                    setStatus("Dados automáticos carregados com sucesso.");
                }
            });
        })
        .catch(err => {
            console.warn(err);
            setStatus(err.message, true);
        });
}

function toTitleCase(str) {
    if (!str) return '';
    return str.toLowerCase().replace(/(?:^|\s|-|\/)\S/g, function(m) { return m.toUpperCase(); });
}

function normalizeForItemMatch(name) {
    if (!name) return '';
    return name
        .toUpperCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[.\-_/]+/g, ' ')
        .replace(/\b(REQ|RQ)\b/g, 'REQUEIJAO')
        .replace(/\b(QJO|QJ)\b/g, 'QUEIJO')
        .replace(/\bMARG\b/g, 'MARGARINA')
        .replace(/\bLING\b/g, 'LINGUICA')
        .replace(/\bVINAG\b/g, 'VINAGRE')
        .replace(/\bBATAT\b/g, 'BATATA')
        .replace(/\bPALH\b/g, 'PALHA')
        .replace(/\bHAMB\b/g, 'HAMBURGUER')
        .replace(/\bMORT\b/g, 'MORTADELA')
        .replace(/\bAPRES\b/g, 'APRESUNTADO')
        .replace(/\b(REFRIG|REFIG|REFR)\b/g, 'REFRIGERANTE')
        .replace(/\b(DETERG|DET)\b/g, 'DETERGENTE')
        .replace(/\b(SABON|SBT)\b/g, 'SABONETE')
        .replace(/\bDESOD\b/g, 'DESODORANTE')
        .replace(/\bBISC\b/g, 'BISCOITO')
        .replace(/\bCHOC\b/g, 'CHOCOLATE')
        .replace(/\bMACARR\b/g, 'MACARRAO')
        .replace(/\bEXTR\b/g, 'EXTRATO')
        .replace(/\s+/g, ' ')
        .trim();
}

function getSimplifiedName(name) {
    if (!name) return '';
    const n = ' ' + normalizeForItemMatch(name) + ' ';

    // 1. Padaria & Pães
    if (n.includes('PAO FRANCES')) return 'Pão Francês';
    if (n.includes('PAO NUTR') || n.includes('PAO PULM') || n.includes('P FORM') || n.includes('PAO ARTES') || n.includes('P HAM PUL') || n.includes('PAO HAMB') || n.includes('PAO PULLM') || n.includes('PAO PULLMAN') || n.includes('PAO TECO') || n.includes('PULLMAN') || n.includes('PAO FOR')) return 'Pão de Forma / Hambúrguer';

    // 2. Laticínios & Frios
    if (n.includes('CREAM CHEESE') || n.includes('QUEIJO C CHEESE')) return 'Cream Cheese';
    if (n.includes('MUSS') || n.includes('QUEIJO MUS')) return 'Queijo Mussarela';
    if (n.includes('QUEIJO T COAL') || n.includes('QUEIJO COALHO')) return 'Queijo Coalho';
    if (n.includes('QUEIJO MINAS')) return 'Queijo Minas';
    if (n.includes('QUEIJO ')) return 'Queijo';
    if (n.includes('PRESUNTO') || n.includes('PRES SADIA') || n.includes('PRES NOBRE') || n.includes('PRES AURORA') || n.includes('PRES FRIMESA') || n.includes(' PRES ')) return 'Presunto';
    if (n.includes('MORTADELA') || n.includes('MORTAD')) return 'Mortadela';
    if (n.includes('RQ BATAVO') || n.includes('REQ CATUP') || n.includes('REQ QUALICOCO') || n.includes('REQUEIJAO') || n.includes('REQUEIJÃO') || n.includes('REQ.') || n.includes('REQ ')) return 'Requeijão';
    if (n.includes('CR LEITE') || n.includes('CR.LEITE') || n.includes('CR LEIT') || n.includes('CREME LEITE') || n.includes('CREME DE LEITE') || n.includes('CR LTE')) return 'Creme de Leite';
    if (n.includes('L COND') || n.includes('L.COND') || n.includes('LEIT COND') || n.includes('LEITE COND')) return 'Leite Condensado';
    if (n.includes('L PO ') || n.includes('LEITE PO') || n.includes('LEITE EM PO') || n.includes('LEITE EM PÓ')) return 'Leite em Pó';
    if (n.includes('LTE ') || n.includes('LEITE ') || n.includes('LEITE L.VIDA')) return 'Leite Líquido';
    if (n.includes('COMP LACT') || n.includes('COMPOSTO LACT')) return 'Composto Lácteo';
    if (n.includes('BEB.LACTEA') || n.includes('BEB LACTEA') || n.includes('BEB. LACTEA')) return 'Bebida Láctea';
    if (n.includes('IOG ') || n.includes('IOG.') || n.includes('IOGURTE') || n.includes('IOG LIQ') || n.includes('IOG MOLICO') || n.includes('IOG NESTLE') || n.includes('IOG ITAM')) return 'Iogurte';
    if (n.includes('MARG ') || n.includes('MARGARINA') || n.includes('MANTEIGA') || n.includes('QUALY')) return 'Margarina / Manteiga';
    if (n.includes('OVOS') || n.includes(' OVO ')) {
        if (!n.includes(' MAC ') && !n.includes('MACARRAO') && !n.includes('BISC') && !n.includes('PAO')) return 'Ovos';
    }
    if (n.includes('APRESUNTADO')) return 'Peito de Peru Fatiado / Apresuntado';

    // 3. Açougue & Carnes
    if (n.includes('CAMARAO') || n.includes('CAMARÃO')) return 'Camarão / Frutos do Mar';
    if (n.includes('FILE PEITO') || n.includes('FILÉ PEITO') || n.includes('F PEITO') || n.includes('FILEZINHO') || n.includes('SASSAM') || n.includes('FGO BELLO') || n.includes('M PEITO') || n.includes('CAR FGO') || n.includes('FILEZ')) return 'Peito de Frango (Filé/Sassami)';
    if (n.includes('SOBRECOXA') || n.includes('COXA FGO')) return 'Sobrecoxa / Coxa de Frango';
    if (n.includes('TEXAS BURGUER') || n.includes('HAMB ') || n.includes('HAMB.') || n.includes('HAMBURGUER') || n.includes('BURGUER')) return 'Hambúrguer';
    if (n.includes('SALSICHA')) return 'Salsicha';
    if (n.includes('LING ') || n.includes('LING.') || n.includes('LINGUICA') || n.includes('LINGUIÇA') || n.includes('LI CAL D') || n.includes('LI FGO')) return 'Linguiça';
    if (n.includes('COST SEARA') || n.includes('COSTELINHA') || n.includes('COSTELA')) return 'Costela / Costelinha';
    if (n.includes('CAPA COXAO') || n.includes('CAPA FILE') || n.includes('CORDAO FILE') || n.includes('CORD F MIG') || n.includes('COXAO MOLE') || n.includes('PALETA') || n.includes('FRALDINHA') || n.includes('MUSCULO') || n.includes('MIOL ACEM') || n.includes('PICANHA') || n.includes('CUPIM') || n.includes('CAR BOV') || n.includes('LAGARTO') || n.includes('AGULHA BOVINA')) return 'Corte de Carne Bovina';

    // 4. Hortifruti - Frutas
    if (n.includes('BANANA')) {
        if (n.includes('PRATA')) return 'Banana Prata';
        if (n.includes('NANICA')) return 'Banana Nanica';
        return 'Banana';
    }
    if (n.includes('MAMAO') || n.includes('MAMÃO')) {
        if (n.includes('PAPAYA') || n.includes('PAPAIA')) return 'Mamão Papaya';
        if (n.includes('FORMOSA')) return 'Mamão Formosa';
        return 'Mamão';
    }
    if (n.includes('PONKAN') || n.includes('TANGERINA')) return 'Tangerina / Ponkan';
    if (n.includes('MELANCIA')) return 'Melancia';
    if (n.includes('MORANGO') || n.includes('MOR P NORTE')) return 'Morango';
    if (n.includes('BANDEJA MACA') || (n.includes('MACA') && !n.includes('MACARR') && !n.includes('MAC ') && !n.includes('MAC.'))) return 'Maçã';
    if (n.includes('UVA ')) return 'Uva';
    if (n.includes('PURAPOLPA') || n.includes('POLP NORTE') || n.includes('POLPA NORTE') || n.includes('POLPA FRUTA') || n.includes('POLPA ')) return 'Polpa de Fruta';
    if (n.includes('TAMARA') || n.includes('TÂMARA')) return 'Tâmara';
    if (n.includes('LIMAO') || n.includes('LIMÃO')) return 'Limão';

    // 5. Hortifruti - Legumes & Verduras
    if (n.includes('CEBOLA')) {
        if (n.includes('ROXA')) return 'Cebola Roxa';
        return 'Cebola';
    }
    if (n.includes('TOMATE') && !n.includes('EXTRATO') && !n.includes('EXT ') && !n.includes('MOLHO') && !n.includes('PASSATA') && !n.includes('PASSAT')) {
        if (n.includes('ROMA') || n.includes('ITALIANO') || n.includes('RASTEIRO') || n.includes('SALADETE')) return 'Tomate Italiano / Rasteiro';
        return 'Tomate';
    }
    if (/\bALHO\b/.test(n) && !n.includes('COALHO')) return 'Alho';
    if (n.includes('CENOURA')) return 'Cenoura';
    if (n.includes('BATATA') && !n.includes('PALHA')) {
        if (n.includes('DOCE')) return 'Batata Doce';
        return 'Batata';
    }
    if (n.includes('MAND AMARELINHA') || n.includes('MANDIOCA')) return 'Mandioca';
    if (n.includes('PEPINO')) return 'Pepino';
    if (n.includes('COENTRO') || n.includes('SALSA ') || n.includes('CHEIRO VERDE') || n.includes('CHEIRO-VERDE')) return 'Cheiro Verde / Temperos';
    if (n.includes('REPOLHO')) return 'Repolho';
    if (n.includes('ALFACE')) return 'Alface';
    if (n.includes('COUVE')) return 'Couve';
    if (n.includes('BROCOLIS') || n.includes('BRÓCOLIS')) return 'Brócolis';

    // 6. Mercearia Básica
    if (n.includes('EXT TOM') || n.includes('EXTR TOM') || n.includes('EXTRATO TOM') || n.includes('MOLHO TOMATE') || n.includes('MOLHO DE TOMATE') || n.includes('PASSATA') || n.includes('PASSAT') || n.includes('MOLHO QUERO') || n.includes('EXT QUERO') || n.includes('EXT FUGINI') || n.includes('EXTRATO FUGINI') || n.includes('EXTRATO')) return 'Extrato / Molho de Tomate';
    if (n.includes('M BARBEC') || n.includes('BARBECUE') || n.includes('MOLHO DAJUDA BARB')) return 'Molho Barbecue';
    if (n.includes('M TARE') || n.includes('TARE SAKURA') || n.includes('SHOYU')) return 'Molho Tarê / Shoyu';
    if (n.includes('CATCH HEINZ') || n.includes('CATCHUP') || n.includes('KETCHUP') || n.includes('MAIONESE')) return 'Condimentos (Ketchup/Maionese)';
    if (n.includes('ARR ') || n.includes('ARROZ')) return 'Arroz';
    if (n.includes('FEIJ ') || n.includes('FEIJAO') || n.includes('FEIJÃO')) return 'Feijão';
    if (n.includes('MAC ') || n.includes('MAC.') || n.includes('MACARRAO') || n.includes('MACARRÃO') || n.includes('ESPAG') || n.includes('PENNE') || n.includes('LASANHA') || n.includes('NISSIN')) return 'Macarrão / Massas';
    if (n.includes('AZ EX') || n.includes('AZ LA') || n.includes('AZEITE')) return 'Azeite';
    if (n.includes('SAL MIRAMAR') || n.includes('SAL REFINADO') || n.includes('SAL GROSSO')) return 'Sal';
    if (n.includes('CAF ') || n.includes('CAFE') || n.includes('CAFÉ')) return 'Café';
    if (n.includes('CAP 3CORAC') || n.includes('CAPPUC')) return 'Cappuccino';
    if (n.includes('KIMILHO') || n.includes('FLOCAO') || n.includes('FLOCÃO')) return 'Flocão de Milho';
    if (n.includes('GOMA MANDIOCA') || n.includes('GOMA MAND') || n.includes('TAPIOCA') || n.includes('GOMA BEIJUBOM')) return 'Tapioca';
    if (n.includes('FAR.MAND') || n.includes('FAR MAND') || n.includes('FARINHA MANDIOCA')) return 'Farinha de Mandioca';
    if (n.includes('FAROFA') || n.includes('FAR P DATERR')) return 'Farofa';
    if (n.includes('MOLICO') || n.includes('F LAC') || n.includes('FAR LAC') || n.includes('F LACTEA')) return 'Farinha Láctea / Composto';
    if (n.includes('AVEIA') || n.includes('AV NAT')) return 'Aveia';
    if (n.includes('AMIDO') || n.includes('MAIZENA')) return 'Amido de Milho';
    if (n.includes('MASSA RAP10')) return 'Massa Rap10';
    if (n.includes('BICARB')) return 'Bicarbonato';
    if (n.includes('MEL ') || n.includes('MEL HOLANDA')) return 'Mel';
    if (n.includes('GERGELIM')) return 'Gergelim';
    if (n.includes('TEMP KITANO') || n.includes('KITANO') || n.includes('CHIMICHU') || n.includes('LEMON PEPP') || n.includes('ACAFRAO') || n.includes('PAPRICA') || n.includes('PÁPRICA')) return 'Tempero';
    if (n.includes('OLEO') || n.includes('ÓLEO')) return 'Óleo de Cozinha';
    if (n.includes('VINAGRE')) return 'Vinagre';
    if (n.includes(' ATUM ')) return 'Atum / Sardinha';
    if (n.includes('ADOC') || n.includes('ADOÇ')) return 'Adoçante';

    // 7. Doces & Snacks
    if (n.includes('NESCAU') || n.includes('ACHOC') || n.includes('TODDY') || n.includes('BEB LAC TOD')) return 'Achocolatado';
    if (n.includes('CHAND') || n.includes('CH BIS') || n.includes('HERSHEYS') || n.includes('CHOC LACTA') || n.includes('CHOC TWIX') || n.includes('CHOCOLATE') || n.includes('CHOC ') || n.includes('CHOC.') || n.includes('BOMB LACTA') || n.includes('BISAO')) return 'Chocolate';
    if (n.includes('SORV')) return 'Sorvete';
    if (n.includes('WAF TRELOSO') || n.includes('WAF VITARE') || n.includes('WAFER')) return 'Biscoito Wafer';
    if (n.includes('BISC ') || n.includes('BISCOITO') || n.includes('BOLACHA') || n.includes('CLUB SOCIAL')) return 'Biscoito';
    if (n.includes('LAYS') || n.includes('RUFFLES') || n.includes('DORITOS')) return 'Salgadinho';
    if (n.includes('PALHA') || n.includes('BATATA PALHA')) return 'Batata Palha';
    if (n.includes('CR AVELA') || n.includes('NUTELLA')) return 'Creme de Avelã';
    if (n.includes('PACOQ S HELENA') || n.includes('PAÇOCA') || n.includes('PACOCA')) return 'Paçoca';

    // 8. Bebidas
    if (n.includes('COCA COLA') || n.includes('COCA-COLA') || n.includes('REFIG COCA')) {
        if (n.includes('S/AC') || n.includes('ZERO') || n.includes('S/ AC')) return 'Coca-Cola Sem Açúcar';
        return 'Coca-Cola';
    }
    if (n.includes('GUARANA') || n.includes('GUAR.') || n.includes('SPRITE') || n.includes('REFRIGERANTE') || n.includes('REFR ') || n.includes('REF.') || n.includes('REFIG ')) return 'Refrigerante';
    if (n.includes('SUCO') || n.includes('DEL VALLE') || n.includes('TAMPICO')) return 'Suco';
    if (n.includes('CERVEJA') || n.includes('CERV BUDW') || n.includes('HEINEKEN')) return 'Cerveja';
    if (n.includes('VINHO') || n.includes('V C GARCIA')) return 'Vinho';
    if (n.includes('AGUA MIN') || n.includes('AGUA S/G') || n.includes('AG AQUARELA')) return 'Água Mineral';
    if (n.includes('TERERE') || n.includes('TERERÊ')) return 'Tererê / Erva Mate';

    // 9. Limpeza
    if (n.includes('DET ') || n.includes('DET.') || n.includes('DETERGENTE') || n.includes('DET.YP') || n.includes('LIMPOL')) return 'Detergente Líquido';
    if (n.includes('AM FOFO') || n.includes('AMAC ') || n.includes('AMACIANTE') || n.includes('COMFORT') || n.includes('DOWNY')) return 'Amaciante de Roupas';
    if (n.includes('LR MINUANO') || n.includes('L ROU') || n.includes('SABÃO EM PÓ') || n.includes('SABAO EM PO')) return 'Sabão em Pó / Lava-Roupas';
    if (n.includes('AGUA SANIT') || n.includes('ÁGUA SANIT') || n.includes('QBOA')) return 'Água Sanitária';
    if (n.includes('LA ACO') || n.includes('LÃ DE AÇO') || n.includes('ASSOLAN') || n.includes('BOMBRIL')) return 'Lã de Aço';
    if (n.includes('DESI ') || n.includes('DESINFETANTE') || n.includes('LYSOFORM') || n.includes('LYSOCLIN') || n.includes('LIMP.') || n.includes('LIMP QBOA') || n.includes('LIMP PERFUMADO')) return 'Desinfetante';
    if (n.includes('CLORO GEL') || n.includes('SAPONAC') || n.includes('SURF') || n.includes('L ALUM TRIEX') || n.includes('LIMP MULTI')) return 'Produtos de Limpeza';
    if (n.includes('ESPONJA') || n.includes('ESP ') || n.includes('ESP BRILHUS')) return 'Esponja de Limpeza';
    if (n.includes('SACO LIXO')) return 'Saco de Lixo';

    // 10. Higiene Pessoal
    if (n.includes('ESCOVA') || n.includes('ESC COL') || n.includes('ESC.DENTAL') || n.includes('ESC DENTAL')) return 'Escova Dental';
    if (n.includes('CD COLG') || n.includes('CREME DENTAL') || n.includes('CR.DENTAL') || n.includes('COLGATE')) return 'Creme Dental';
    if (n.includes('REXONA') || n.includes('DOVE') || n.includes('DESODORANTE') || n.includes('DES.') || n.includes('D REX') || n.includes('COND DOVE')) return 'Desodorante';
    if (n.includes('SHAMPOO') || n.includes('CONDICIONADOR') || n.includes('SH+CO') || n.includes('CR ELSEVE') || n.includes('MASC OX') || n.includes('CR SKALA') || n.includes('DOVE SH') || n.includes('MASC TRA PANT') || n.includes('SH OX')) return 'Shampoo / Condicionador';
    if (n.includes('SAB LUX') || n.includes('SAB.') || n.includes('SABONETE') || n.includes('SBT ') || n.includes('ST LUX') || n.includes('SAB BARRA') || n.includes('SB YPE')) return 'Sabonete';
    if (n.includes('LISTERINE') || n.includes('ENXAG')) return 'Enxaguante Bucal';
    if (n.includes('PH FLORAL') || n.includes('P HIG') || n.includes('PAPEL HIG')) return 'Papel Higiênico';
    if (n.includes('ABS ') || n.includes('ABSORVENTE') || n.includes('PROT DIAR') || n.includes('CAREFREE') || n.includes('SEMPRE LIVRE')) return 'Absorvente Higiênico';
    if (n.includes('HASTES') || n.includes('COTONET') || n.includes('COTONELA')) return 'Cotonetes / Hastes Flexíveis';
    if (n.includes('TOAL PIQUITUCHO') || n.includes('TOA COTTON') || n.includes('TOALHA UMEDECIDA') || n.includes('TOA PIQUIT')) return 'Toalha Umedecida';
    if (n.includes('ESPUMA PREST') || n.includes('AP PREST') || n.includes('AP.BARB') || n.includes('PRESTO') || n.includes('GILLETTE')) return 'Aparelho / Espuma de Barbear';
    if (n.includes('HID NIVEA') || n.includes('HIDRATANTE') || n.includes('LEIT HID PAIXAO')) return 'Hidratante';
    if (n.includes('SER DOV') || n.includes('SERUM')) return 'Sérum Corporal';
    if (n.includes('OLEO CR') || n.includes('OL PANT') || n.includes('OLEO BAN DAB')) return 'Óleo Capilar';
    if (n.includes('ALG COTTON') || n.includes('ALGODAO') || n.includes('ALGODÃO')) return 'Algodão';

    // 11. Utilidades
    if (n.includes('TOALHA SOCIAL') || n.includes('T PAP') || n.includes('PAPEL TOALHA') || n.includes('TOALHA PAP')) return 'Papel Toalha';
    if (n.includes('PILHA') || n.includes('BATERIA')) return 'Pilha / Bateria';
    if (n.includes('FILME PVC') || n.includes('FILM WYDA')) return 'Filme PVC';
    if (n.includes('SC HERM') || n.includes('SACO HERM')) return 'Saco Hermético';
    if (n.includes('FILTRO BRIGITTA') || n.includes('FILTRO BRAS') || n.includes('FILTRO 3 COR')) return 'Filtro de Café';
    if (n.includes('SACOLA')) return 'Sacola Plástica';
    if (n.includes('LIXEIRA')) return 'Lixeira';
    if (n.includes('PACOTE DIVERSOS') || n.includes('PACOTES')) return 'Pacote Diversos';

    return toTitleCase(name);
}

const CATEGORY_ALIASES = {
    'pão francês': 'Padaria',
    'pao francês': 'Padaria',
    'pão de forma / hambúrguer': 'Padaria',
    'queijo mussarela': 'Laticínios & Frios',
    'queijo coalho': 'Laticínios & Frios',
    'queijo minas': 'Laticínios & Frios',
    'queijo': 'Laticínios & Frios',
    'vinagre': 'Mercearia Básica',
    'atum / sardinha': 'Mercearia Básica',
    'presunto': 'Laticínios & Frios',
    'mortadela': 'Laticínios & Frios',
    'leite líquido': 'Laticínios & Frios',
    'leite em pó': 'Laticínios & Frios',
    'leite condensado': 'Laticínios & Frios',
    'creme de leite': 'Laticínios & Frios',
    'composto lácteo': 'Laticínios & Frios',
    'iogurte': 'Laticínios & Frios',
    'requeijão': 'Laticínios & Frios',
    'cream cheese': 'Laticínios & Frios',
    'margarina / manteiga': 'Laticínios & Frios',
    'ovos': 'Laticínios & Frios',
    'peito de peru fatiado / apresuntado': 'Laticínios & Frios',
    'bebida láctea': 'Laticínios & Frios',
    'camarão / frutos do mar': 'Açougue',
    'peito de frango (filé/sassami)': 'Açougue',
    'sobrecoxa / coxa de frango': 'Açougue',
    'hambúrguer': 'Açougue',
    'salsicha': 'Açougue',
    'linguiça': 'Açougue',
    'costela / costelinha': 'Açougue',
    'corte de carne bovina': 'Açougue',
    'maçã': 'Hortifruti - Frutas',
    'banana': 'Hortifruti - Frutas',
    'banana prata': 'Hortifruti - Frutas',
    'banana nanica': 'Hortifruti - Frutas',
    'mamão': 'Hortifruti - Frutas',
    'mamão papaya': 'Hortifruti - Frutas',
    'mamão formosa': 'Hortifruti - Frutas',
    'tangerina / ponkan': 'Hortifruti - Frutas',
    'melancia': 'Hortifruti - Frutas',
    'morango': 'Hortifruti - Frutas',
    'uva': 'Hortifruti - Frutas',
    'polpa de fruta': 'Hortifruti - Frutas',
    'tâmara': 'Hortifruti - Frutas',
    'limão': 'Hortifruti - Frutas',
    'cebola': 'Hortifruti - Legumes',
    'cebola roxa': 'Hortifruti - Legumes',
    'tomate': 'Hortifruti - Legumes',
    'tomate italiano / rasteiro': 'Hortifruti - Legumes',
    'alho': 'Hortifruti - Legumes',
    'cenoura': 'Hortifruti - Legumes',
    'batata': 'Hortifruti - Legumes',
    'batata doce': 'Hortifruti - Legumes',
    'mandioca': 'Hortifruti - Legumes',
    'pepino': 'Hortifruti - Legumes',
    'cheiro verde / temperos': 'Hortifruti - Legumes',
    'repolho': 'Hortifruti - Legumes',
    'alface': 'Hortifruti - Legumes',
    'couve': 'Hortifruti - Legumes',
    'brócolis': 'Hortifruti - Legumes',
    'extrato / molho de tomate': 'Mercearia Básica',
    'molho barbecue': 'Mercearia Básica',
    'molho tarê / shoyu': 'Mercearia Básica',
    'condimentos (ketchup/maionese)': 'Mercearia Básica',
    'arroz': 'Mercearia Básica',
    'feijão': 'Mercearia Básica',
    'macarrão / massas': 'Mercearia Básica',
    'azeite': 'Mercearia Básica',
    'sal': 'Mercearia Básica',
    'café': 'Mercearia Básica',
    'cappuccino': 'Mercearia Básica',
    'flocão de milho': 'Mercearia Básica',
    'tapioca': 'Mercearia Básica',
    'farinha de mandioca': 'Mercearia Básica',
    'farofa': 'Mercearia Básica',
    'farinha láctea / composto': 'Mercearia Básica',
    'aveia': 'Mercearia Básica',
    'amido de milho': 'Mercearia Básica',
    'massa rap10': 'Mercearia Básica',
    'bicarbonato': 'Mercearia Básica',
    'mel': 'Mercearia Básica',
    'gergelim': 'Mercearia Básica',
    'tempero': 'Mercearia Básica',
    'óleo de cozinha': 'Mercearia Básica',
    'adoçante': 'Mercearia Básica',
    'achocolatado': 'Doces & Snacks',
    'chocolate': 'Doces & Snacks',
    'sorvete': 'Doces & Snacks',
    'biscoito wafer': 'Doces & Snacks',
    'biscoito': 'Doces & Snacks',
    'salgadinho': 'Doces & Snacks',
    'batata palha': 'Doces & Snacks',
    'creme de avelã': 'Doces & Snacks',
    'paçoca': 'Doces & Snacks',
    'coca-cola': 'Bebidas',
    'coca-cola sem açúcar': 'Bebidas',
    'refrigerante': 'Bebidas',
    'suco': 'Bebidas',
    'cerveja': 'Bebidas',
    'vinho': 'Bebidas',
    'água mineral': 'Bebidas',
    'tererê / erva mate': 'Bebidas',
    'detergente líquido': 'Limpeza',
    'amaciante de roupas': 'Limpeza',
    'sabão em pó / lava-roupas': 'Limpeza',
    'água sanitária': 'Limpeza',
    'lã de aço': 'Limpeza',
    'desinfetante': 'Limpeza',
    'produtos de limpeza': 'Limpeza',
    'esponja de limpeza': 'Limpeza',
    'saco de lixo': 'Limpeza',
    'desodorante': 'Higiene Pessoal',
    'shampoo / condicionador': 'Higiene Pessoal',
    'sabonete': 'Higiene Pessoal',
    'creme dental': 'Higiene Pessoal',
    'enxaguante bucal': 'Higiene Pessoal',
    'escova dental': 'Higiene Pessoal',
    'papel higiênico': 'Higiene Pessoal',
    'absorvente higiênico': 'Higiene Pessoal',
    'cotonetes / hastes flexíveis': 'Higiene Pessoal',
    'toalha umedecida': 'Higiene Pessoal',
    'aparelho / espuma de barbear': 'Higiene Pessoal',
    'hidratante': 'Higiene Pessoal',
    'sérum corporal': 'Higiene Pessoal',
    'óleo capilar': 'Higiene Pessoal',
    'algodão': 'Higiene Pessoal',
    'papel toalha': 'Utilidades',
    'pilha / bateria': 'Utilidades',
    'filme pvc': 'Utilidades',
    'saco hermético': 'Utilidades',
    'filtro de café': 'Utilidades',
    'sacola plástica': 'Utilidades',
    'lixeira': 'Utilidades',
    'pacote diversos': 'Utilidades'
};

function processData(data, replace = true) {
    if (replace) {
        marketData = data;
        groupedProducts = {};
    } else {
        marketData = marketData.concat(data); // Append
    }

    // Carregar compras salvas no localStorage
    const userPurchases = JSON.parse(localStorage.getItem('feiraCertaUserPurchases')) || [];

    // Unir os dados históricos do CSV e os dados inseridos manualmente pelo usuário
    const allData = [...marketData];
    
    // Evitar duplicar compras locais que já estejam refletidas nos dados do CSV
    const existingSignatures = new Set(marketData.map(d => {
        const prod = d['Produto']?.trim() || '';
        const mkt = d['Fornecedor']?.trim() || '';
        const date = d['Data']?.trim() || '';
        const qty = d['Quantidade']?.toString().replace(/\s/g, '').replace(',', '.') || '1';
        const price = d['Valor Unitário (R$)']?.toString().replace(/\s/g, '').replace(',', '.') || '0';
        return `${prod}_${mkt}_${date}_${qty}_${price}`;
    }));

    userPurchases.forEach(p => {
        const qtyStr = (p.qty || 1).toString();
        const priceStr = (p.price || 0).toString();
        const sig = `${p.product}_${p.market}_${p.date}_${qtyStr}_${priceStr}`;
        if (!existingSignatures.has(sig)) {
            allData.push({
                'Produto': p.product,
                'Fornecedor': p.market,
                'Preço': priceStr,
                'Quantidade': qtyStr,
                'Unidade': p.unit || 'UN',
                'Data': p.date
            });
        }
    });

    let markets = new Set();
    let dates = [];

    // Reprocess entirely 
    groupedProducts = {};

    allData.forEach(row => {
        const originalProduct = row['Produto']?.trim();
        if (!originalProduct) return;
        if (excludedItems.includes(originalProduct)) return; // Ignorar itens excluídos
        const dateRaw = row['Data']?.trim();
        const market = row['Fornecedor']?.trim();

        // Product name is simplified automatically to group similar items + user aliases
        let product = resolveAlias(getSimplifiedName(originalProduct));
        let customCat = null;

        if (itemOverrides[originalProduct] && itemOverrides[originalProduct].customCategory) {
            customCat = itemOverrides[originalProduct].customCategory;
        }

        const unitKey = Object.keys(row).find(k => k.toLowerCase().includes('unit') || k.toLowerCase().includes('preço') || k.toLowerCase().includes('preco'));
        let rawPriceStr = (unitKey ? row[unitKey] : "0").toString();

        rawPriceStr = rawPriceStr.replace(/\s/g, '').replace(',', '.');
        const price = parseFloat(rawPriceStr);
        const unit = row['Unidade'] || 'UN';

        let qtyRaw = row['Quantidade'] ? row['Quantidade'].toString().replace(/\s/g, '').replace(',', '.') : "1";
        let parsedQty = parseFloat(qtyRaw);
        if (isNaN(parsedQty) || parsedQty <= 0) parsedQty = 1;

        if (!product) return;

        if (!groupedProducts[product]) {
            groupedProducts[product] = [];
        }

        groupedProducts[product].push({
            date: dateRaw,
            datetime: parseDate(dateRaw),
            market: market,
            price: isNaN(price) ? 0 : price,
            qty: parsedQty,
            unit: unit,
            originalName: originalProduct,
            customCategory: customCat
        });

        if (market) markets.add(market);

        const dt = parseDate(dateRaw);
        if (dt) dates.push(dt);
    });

    // Update stats
    document.getElementById('totalProducts').textContent = Object.keys(groupedProducts).length;
    document.getElementById('totalMarkets').textContent = markets.size;

    if (dates.length > 0) {
        const validDates = dates.filter(d => !isNaN(d));
        if (validDates.length > 0) {
            const latestDate = new Date(Math.max(...validDates));
            document.getElementById('lastDate').textContent = latestDate.toLocaleDateString('pt-BR');
        }
    }

    // Gasto do mês atual
    const now = new Date();
    const curMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    let curMonthTotal = 0;
    Object.values(groupedProducts).forEach(hist => {
        hist.forEach(h => {
            if (h.datetime && !isNaN(h.datetime)) {
                const mk = `${h.datetime.getFullYear()}-${String(h.datetime.getMonth() + 1).padStart(2, '0')}`;
                if (mk === curMonthKey) curMonthTotal += h.price * h.qty;
            }
        });
    });
    const statMonthEl = document.getElementById('statMonthTotal');
    if (statMonthEl) {
        statMonthEl.style.display = curMonthTotal > 0 ? 'flex' : 'none';
        const el = document.getElementById('currentMonthTotal');
        if (el) el.textContent = formatCurrency(curMonthTotal);
    }

    // Mostrar secao de acoes rapidas
    const qaSection = document.getElementById('quickActionsSection');
    if (qaSection) qaSection.style.display = 'block';

    initCategoryFilters();
    renderProducts();
    updateSynonymsBadge();
    updateFinanceDashboard();
    renderEconomyTips();
    renderCategorySpending();
    initCalendar();
    updateExcludedCount();

    // Inicializa meses do Comparativo
    initCompareMonths();
    if (document.getElementById('compareView') && document.getElementById('compareView').style.display === 'block') {
        updateCompareView();
    }
}

function resolveCategory(name) {
    if (groupedProducts[name] && groupedProducts[name][0].customCategory) {
        return groupedProducts[name][0].customCategory;
    }
    return getCategory(name);
}

function initCategoryFilters() {
    const container = document.getElementById('categoryFilters');
    if (!container) return;

    // As categorias originais
    const cats = new Set();
    Object.keys(groupedProducts).forEach(name => cats.add(resolveCategory(name)));

    const sortedCats = Array.from(cats).sort((a, b) => {
        if (a === 'Outros') return 1;
        if (b === 'Outros') return -1;
        return a.localeCompare(b);
    });

    container.innerHTML = '';

    const btnTodas = document.createElement('button');
    btnTodas.className = `category-chip ${activeCategory === 'Todas' ? 'active' : ''}`;
    btnTodas.textContent = 'Topo';
    btnTodas.addEventListener('click', () => {
        activeCategory = 'Todas';
        updateCategoryUI();
        const grid = document.getElementById('productsGrid');
        if (grid) grid.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    container.appendChild(btnTodas);

    sortedCats.forEach(cat => {
        const btn = document.createElement('button');
        btn.className = `category-chip color-${getColorClassForCategory(cat)} ${activeCategory === cat ? 'active' : ''}`;
        btn.textContent = cat;
        btn.addEventListener('click', () => {
            activeCategory = cat;
            updateCategoryUI();

            const safeId = "cat-" + cat.replace(/\s+/g, '-').replace(/[^a-zA-Z0-9\-]/g, '');
            const target = document.getElementById(safeId);
            if (target) {
                target.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
        });
        container.appendChild(btn);
    });
}

function updateCategoryUI() {
    const container = document.getElementById('categoryFilters');
    if (!container) return;
    container.querySelectorAll('.category-chip').forEach(btn => {
        if (btn.textContent === activeCategory) {
            btn.classList.add('active');
            btn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
        } else {
            btn.classList.remove('active');
        }
    });
}

function parseDate(dateStr) {
    if (!dateStr) return null;
    const parts = dateStr.split('/');
    if (parts.length === 3) {
        return new Date(`${parts[2]}-${parts[1]}-${parts[0]}T12:00:00`);
    }
    return new Date(dateStr);
}

function formatCurrency(value) {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
}

function renderProducts(filter = '') {
    productsGrid.innerHTML = '';
    const query = filter.toLowerCase();

    const productNames = Object.keys(groupedProducts).filter(name =>
        name.toLowerCase().includes(query)
    );

    // Group filtered products by category
    const categorizedDisplay = {};
    productNames.forEach(name => {
        const cat = resolveCategory(name);
        if (!categorizedDisplay[cat]) {
            categorizedDisplay[cat] = [];
        }
        categorizedDisplay[cat].push(name);
    });

    // Sort categories alphabetically (Outros at the end)
    const categories = Object.keys(categorizedDisplay).sort((a, b) => {
        if (a === 'Outros') return 1;
        if (b === 'Outros') return -1;
        return a.localeCompare(b);
    });

    if (categories.length === 0) {
        productsGrid.innerHTML = '<div style="grid-column: 1 / -1; text-align: center; padding: 2rem; color: var(--text-secondary);">Nenhum produto listado. Tente carregar o arquivo CSV.</div>';
        return;
    }

    categories.forEach(cat => {
        // Obter ID seguro para ancorar o scroll
        const safeId = "cat-" + cat.replace(/\s+/g, '-').replace(/[^a-zA-Z0-9\-]/g, '');
        const colorName = getColorClassForCategory(cat);

        // Create Category Header
        const header = document.createElement('div');
        header.id = safeId;
        header.className = "section-header w-100";
        header.style.gridColumn = "1 / -1";
        header.innerHTML = `<h2 class="color-${colorName}"><i class="ph ph-tag"></i> ${cat}</h2>`;
        productsGrid.appendChild(header);

        // Sort items inside category alphabetically
        categorizedDisplay[cat].sort();

        categorizedDisplay[cat].forEach(name => {
            const history = groupedProducts[name];
            // Sort history by date descending
            history.sort((a, b) => b.datetime - a.datetime);

            const latestEntry = history[0];
            const formattedName = name;

            const card = document.createElement('div');
            card.className = "product-card card-" + colorName;

            const inCart = shoppingCart[name] !== undefined;
            const cartBtnClass = inCart ? 'btn-cart in-cart' : 'btn-cart';
            const cartIcon = inCart ? '<i class="ph ph-trash"></i>' : '<i class="ph ph-plus"></i>';
            const cartBtnTitle = inCart ? 'Remover da Lista' : 'Adicionar à Lista';

            const econ = getMarketPriceComparison(name);
            let econBadgeHtml = '';
            if (econ && econ.diffPercent >= 5) {
                econBadgeHtml = `
                    <div class="economy-badge" title="Mais barato no ${econ.cheapestMarket} (${formatCurrency(econ.minPrice)}) vs ${econ.expensiveMarket} (${formatCurrency(econ.maxPrice)})">
                        <i class="ph ph-piggy-bank"></i> Mais barato no <strong>${econ.cheapestMarket}</strong> (${formatCurrency(econ.minPrice)})
                    </div>
                `;
            }

            card.innerHTML = `
                <div class="product-title" title="${formattedName}">${formattedName}</div>
                <div class="product-latest">
                    <div class="price-tag">${formatCurrency(latestEntry.price)}</div>
                    <div class="market-tag">
                        <i class="ph ph-storefront"></i>
                        <span style="max-width: 120px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" title="${latestEntry.market}">
                            ${latestEntry.market}
                        </span>
                    </div>
                </div>
                <div style="font-size: 0.8rem; color: var(--text-secondary); margin-bottom: 0.5rem; display:flex; flex-wrap:wrap; align-items:center; gap:0.35rem;">
                    <span>Última compra: ${latestEntry.date} &bull; ${latestEntry.unit}</span>
                    ${(() => { const nm = extractUnitMeasurement(latestEntry.originalName, latestEntry.unit, latestEntry.price); return nm ? `<span class="unit-norm-badge" title="Preço normalizado por unidade">${nm.label}</span>` : ''; })()}
                    ${(() => { const tp = getTargetPrice(name); return tp > 0 ? `<span class="target-price-pill" title="Preço alvo definido"><i class="ph ph-target"></i> Alvo: ${formatCurrency(tp)}</span>` : ''; })()}
                </div>
                ${econBadgeHtml}
                <div class="sparkline-container" title="Variação de Preço">
                    ${generateSparklineSVG(history, colorName)}
                </div>
                <div class="product-actions">
                    <button class="btn-outline view-history-btn" data-product="${name}" title="Ver Histórico">
                        <i class="ph ph-chart-line-up"></i>
                    </button>
                    <button class="btn-outline edit-product-btn" data-product="${name}" title="Editar Categoria e Prioridade">
                        <i class="ph ph-pencil-simple"></i>
                    </button>
                    <button class="btn-outline delete-product-btn" data-product="${name}" title="Ocultar Produto" style="color: var(--danger); border-color: rgba(239, 68, 68, 0.2);">
                        <i class="ph ph-trash"></i>
                    </button>
                    <button class="${cartBtnClass} toggle-cart-btn" data-product="${name}" data-price="${latestEntry.price}" title="${cartBtnTitle}">
                        ${cartIcon}
                    </button>
                </div>
            `;
            productsGrid.appendChild(card);
        });
    });

    // Attach History Events
    document.querySelectorAll('.view-history-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const prodName = e.currentTarget.getAttribute('data-product');
            openModal(prodName);
        });
    });

    // Attach Edit Events
    document.querySelectorAll('.edit-product-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const prodName = e.currentTarget.getAttribute('data-product');
            openEditModal(prodName);
        });
    });

    // Attach Delete Events
    document.querySelectorAll('.delete-product-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const prodName = e.currentTarget.getAttribute('data-product');
            excludeProduct(prodName);
        });
    });

    // Attach Cart Events
    document.querySelectorAll('.toggle-cart-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const prodName = e.currentTarget.getAttribute('data-product');
            const price = parseFloat(e.currentTarget.getAttribute('data-price'));
            toggleCartItem(prodName, price);
            renderProducts(searchInput.value); // Quick re-render to update button state
        });
    });
}

function generateSparklineSVG(history, colorName) {
    if (!history || history.length < 2) return '<div class="sparkline-empty">Poucos dados numéricos</div>';

    const data = [...history].sort((a, b) => a.datetime - b.datetime).map(h => h.price);
    const min = Math.min(...data);
    const max = Math.max(...data);
    const range = max - min;
    const width = 100;
    const height = 30;
    const padding = 3;

    // Convert price values to XY coordinates mapping to SVG bounds
    const points = data.map((val, i) => {
        const x = (i / (data.length - 1)) * width;
        let y = height / 2; // default centered straight line if all prices are equal
        if (range !== 0) {
            y = height - padding - ((val - min) / range) * (height - padding * 2);
        }
        return `${x.toFixed(1)},${y.toFixed(1)}`;
    });

    const svgId = 'spark_' + Math.random().toString(36).substr(2, 9);

    return `
        <svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" class="sparkline-svg" xmlns="http://www.w3.org/2000/svg">
            <defs>
                <linearGradient id="${svgId}" x1="0" x2="0" y1="0" y2="1">
                    <stop offset="0%" stop-color="var(--cat-${colorName})" stop-opacity="0.3"/>
                    <stop offset="100%" stop-color="var(--cat-${colorName})" stop-opacity="0"/>
                </linearGradient>
            </defs>
            <polyline fill="none" stroke="var(--cat-${colorName})" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" points="${points.join(' ')}"/>
            <polygon fill="url(#${svgId})" points="${points[0].split(',')[0]},${height} ${points.join(' ')} ${points[points.length - 1].split(',')[0]},${height}"/>
        </svg>
    `;
}

// Categorias consideradas perecíveis (compra semanal)
const PERISHABLE_CATEGORIES = [
    'Hortifruti - Frutas', 'Hortifruti - Legumes', 'Laticínios & Frios', 'Padaria'
];

// Verifica se um produto é perecível (compra semanal)
function isPerishable(name) {
    const cat = resolveCategory(name);
    return PERISHABLE_CATEGORIES.some(p => cat.includes(p.split(' ')[0]));
}

function generateSmartList() {
    if (!groupedProducts || Object.keys(groupedProducts).length === 0) {
        setStatus("Nenhum dado carregado para gerar a lista inteligente.", true);
        return;
    }

    const today = new Date();
    const todayMs = today.getTime();
    const dayOfMonth = today.getDate();
    const cutoffMs = todayMs - (DATA_CUTOFF_MONTHS * 30.44 * 24 * 60 * 60 * 1000);

    let periodoLabel;
    let compradoEsseMes = false;
    if (dayOfMonth <= 10) {
        periodoLabel = 'primeira semana';
    } else if (dayOfMonth >= 21) {
        periodoLabel = 'última semana';
    } else {
        periodoLabel = 'meio do mês';
        compradoEsseMes = true;
    }

    const currentMonthKey = `${today.getFullYear()}-${today.getMonth()}`;

    const scoredProducts = Object.keys(groupedProducts)
        .map(name => {
            const history = groupedProducts[name];
            const validHistory = history.filter(h => h.datetime && !isNaN(h.datetime.getTime()));
            if (validHistory.length < 1) return null;

            const sortedHistory = [...validHistory].sort((a, b) => b.datetime - a.datetime);
            const msSinceLast = todayMs - sortedHistory[0].datetime.getTime();

            // Ignorar comprado nos últimos 3 dias
            if (msSinceLast < (3 * 24 * 60 * 60 * 1000)) return null;

            // Perecíveis (frutas, legumes, frios, padaria) são geridos pela Reposição Semanal;
            // excluí-los da Feira do Mês evita duplicação
            if (isPerishable(name)) return null;

            // No meio do mês: pular itens já comprados este mês
            if (compradoEsseMes) {
                const jaComprado = validHistory.some(h => {
                    const mk = `${h.datetime.getFullYear()}-${h.datetime.getMonth()}`;
                    return mk === currentMonthKey;
                });
                if (jaComprado) return null;
            }

            const recentHistory = validHistory.filter(h => h.datetime.getTime() >= cutoffMs);
            const histForCalc = recentHistory.length >= 1 ? recentHistory : validHistory;

            // A feira mensal é feita na primeira ou última semana de cada mês.
            // Portanto, não filtramos os itens pelo dia médio de compra, garantindo que
            // a lista completa da feira mensal seja gerada seja qual for a semana escolhida.

            // Calcular quantidade e gasto mensais médios
            const byMonth = {};
            histForCalc.forEach(h => {
                const mk = `${h.datetime.getFullYear()}-${h.datetime.getMonth()}`;
                if (!byMonth[mk]) byMonth[mk] = { qty: 0, spend: 0 };
                byMonth[mk].qty += h.qty;
                byMonth[mk].spend += h.price * h.qty;
            });

            const months = Object.values(byMonth);
            const monthsCount = months.length;
            const avgMonthlyQty = months.reduce((s, m) => s + m.qty, 0) / monthsCount;
            const avgMonthlySpend = months.reduce((s, m) => s + m.spend, 0) / monthsCount;
            const recommendedQty = Math.max(1, Math.round(avgMonthlyQty));

            // Score = meses presentes × gasto mensal médio
            // Itens caros e recorrentes ficam no topo
            const score = monthsCount * avgMonthlySpend;

            return {
                name,
                score,
                monthsCount,
                frequency: histForCalc.length,
                recommendedQty,
                latestPrice: sortedHistory[0].price,
                avgMonthlySpend
            };
        })
        .filter(Boolean)
        .sort((a, b) => b.score - a.score);

    const topItems = scoredProducts.slice(0, 150);

    let addedCount = 0;
    topItems.forEach(item => {
        if (!shoppingCart[item.name]) {
            shoppingCart[item.name] = { price: item.latestPrice, qty: item.recommendedQty };
            addedCount += item.recommendedQty;
        }
    });

    updateCartUI();
    renderProducts(searchInput.value);

    if (addedCount > 0) {
        setStatus(`🛒 Feira do ${periodoLabel}: ${topItems.length} itens priorizados por recorrência e valor!`);
    } else {
        setStatus("Todos os itens sugeridos já estão na sua lista.");
    }
}

function generateExpiringList() {
    if (!groupedProducts || Object.keys(groupedProducts).length === 0) {
        setStatus("Nenhum dado carregado.", true);
        return;
    }

    const todayMs = new Date().getTime();
    const cutoffMs = todayMs - (DATA_CUTOFF_MONTHS * 30.44 * 24 * 60 * 60 * 1000);

    // Separar candidatos: perecíveis (prioridade máxima) e demais itens com ciclo curto
    let perishaveis = [];
    let outrosCandidatos = [];

    Object.keys(groupedProducts).forEach(name => {
        const history = groupedProducts[name];
        const validHistory = history.filter(h => h.datetime && !isNaN(h.datetime.getTime()));
        if (validHistory.length < 1) return;

        const allSorted = [...validHistory].sort((a, b) => b.datetime - a.datetime);
        const lastEntry = allSorted[0];
        const msSinceLast = todayMs - lastEntry.datetime.getTime();

        // Ignorar se comprado há menos de 2 dias
        if (msSinceLast < (2 * 24 * 60 * 60 * 1000)) return;

        const isPerish = isPerishable(name);

        // --- Cálculo do ciclo de consumo ---
        const recentHistory = validHistory.filter(h => h.datetime.getTime() >= cutoffMs);
        const histForCycle = recentHistory.length >= 2 ? recentHistory : validHistory;
        const sortedForCycle = [...histForCycle].sort((a, b) => a.datetime - b.datetime);

        // Agrupar por dia
        const byDay = {};
        sortedForCycle.forEach(h => {
            const dk = h.datetime.toISOString().slice(0, 10);
            if (!byDay[dk]) byDay[dk] = { ms: h.datetime.getTime(), qty: 0 };
            byDay[dk].qty += h.qty;
        });
        const dayKeys = Object.keys(byDay).sort();

        // Para perecíveis com apenas 1 ocorrência, usar ciclo fixo de 7 dias
        let avgCycleMsPerUnit;
        if (dayKeys.length >= 2) {
            let diffMs = 0, units = 0;
            for (let i = 1; i < dayKeys.length; i++) {
                diffMs += byDay[dayKeys[i]].ms - byDay[dayKeys[i - 1]].ms;
                units += byDay[dayKeys[i - 1]].qty;
            }
            avgCycleMsPerUnit = units > 0 ? diffMs / units : 7 * 24 * 60 * 60 * 1000;
        } else if (isPerish) {
            // Perecível com 1 compra: assume ciclo de 7 dias
            avgCycleMsPerUnit = 7 * 24 * 60 * 60 * 1000;
        } else {
            return; // Não-perecível sem histórico suficiente: pular
        }

        // Quantidade da última compra (agrupada pelo dia)
        const lastDayKey = lastEntry.datetime.toISOString().slice(0, 10);
        let lastQty = 0;
        validHistory.forEach(h => {
            if (h.datetime.toISOString().slice(0, 10) === lastDayKey) lastQty += h.qty;
        });
        if (lastQty <= 0) lastQty = 1;

        const expectedLifeMs = lastQty * avgCycleMsPerUnit;
        if (expectedLifeMs <= 0) return;

        const urgencyScore = msSinceLast / expectedLifeMs;

        // Perecíveis: incluir a partir de 0.5 (já estão quase no fim)
        // Não-perecíveis: só incluir entre 0.7 e 3.5
        const minScore = isPerish ? 0.5 : 0.7;
        const maxScore = isPerish ? 5.0 : 3.5;
        if (urgencyScore < minScore || urgencyScore > maxScore) return;

        // Quantidade mínima recomendada para reposição semanal
        // Perecíveis: 1 unidade (quantidade mínima)
        // Demais: média histórica
        let recommendedQty;
        if (isPerish) {
            recommendedQty = 1;
        } else {
            const totalRecentQty = sortedForCycle.reduce((s, h) => s + h.qty, 0);
            recommendedQty = Math.max(1, Math.round(totalRecentQty / sortedForCycle.length));
        }

        let urgencyLabel;
        if (urgencyScore >= 2.0) urgencyLabel = '🔴 Atrasado';
        else if (urgencyScore >= 1.0) urgencyLabel = '🟠 Na hora';
        else urgencyLabel = '🟡 Em breve';

        const candidate = {
            name,
            urgency: urgencyScore,
            urgencyLabel,
            recommendedQty,
            latestPrice: lastEntry.price,
            isPerish,
            cycleAvgDays: Math.round(avgCycleMsPerUnit / (24 * 60 * 60 * 1000))
        };

        if (isPerish) {
            perishaveis.push(candidate);
        } else {
            outrosCandidatos.push(candidate);
        }
    });

    // Ordenar: perecíveis por urgência, depois demais por urgência
    perishaveis.sort((a, b) => b.urgency - a.urgency);
    outrosCandidatos.sort((a, b) => b.urgency - a.urgency);

    // Perecíveis têm prioridade: até 15 itens perecíveis + 5 outros
    const topPerish = perishaveis.slice(0, 15);
    const topOutros = outrosCandidatos.slice(0, 5);
    const topItems = [...topPerish, ...topOutros];

    let addedCount = 0;
    topItems.forEach(item => {
        if (!shoppingCart[item.name]) {
            shoppingCart[item.name] = { price: item.latestPrice, qty: item.recommendedQty };
            addedCount += item.recommendedQty;
        }
    });

    updateCartUI();
    renderProducts(searchInput.value);

    if (addedCount > 0) {
        const atrasados = topItems.filter(i => i.urgency >= 2.0).length;
        const emBreve = topItems.filter(i => i.urgency < 1.0).length;
        let msg = `🥬 Reposição semanal: ${topPerish.length} perecíveis + ${topOutros.length} outros.`;
        if (atrasados > 0) msg += ` (${atrasados} atrasados!)`;
        else if (emBreve > 0) msg += ` (${emBreve} chegando ao fim)`;
        setStatus(msg);
    } else if (topItems.length > 0) {
        setStatus("Os itens de reposição já estão na sua lista.");
    } else {
        setStatus("Nenhum perecível precisa de reposição agora (ou faltam dados históricos).");
    }
}

function toggleCartItem(name, price) {
    if (shoppingCart[name]) {
        delete shoppingCart[name];
    } else {
        shoppingCart[name] = { price: price, qty: 1 };
    }
    updateCartUI();
}

function updateCartQuantity(name, delta) {
    if (shoppingCart[name]) {
        shoppingCart[name].qty += delta;
        if (shoppingCart[name].qty <= 0) {
            delete shoppingCart[name];
        }
    }
    updateCartUI();
    renderProducts(searchInput.value);
}

let cartActiveCatFilter = 'Todos';
let cartViewMode = 'category'; // 'category' | 'priority' | 'alphabetical'

function updateCartUI() {
    saveCartToStorage();
    const listContainer = document.getElementById('cartItemsList');
    const badge = document.getElementById('cartBadge');
    const totalEl = document.getElementById('cartTotalValue');
    const shareBtn = document.getElementById('shareWhatsAppBtn');
    const countStatEl = document.getElementById('cartCountStat');
    const totalStatEl = document.getElementById('cartTotalStat');
    const catFilterWrapper = document.getElementById('cartCatFilterWrapper');
    const catFilterContainer = document.getElementById('cartCatFilter');

    if (!listContainer) return;
    listContainer.innerHTML = '';

    let totalItems = 0;
    let totalPrice = 0;
    const itemsKeys = Object.keys(shoppingCart);

    if (itemsKeys.length === 0) {
        listContainer.innerHTML = `
            <div class="empty-cart-msg">
                <i class="ph ph-basket" style="font-size: 2.5rem; opacity: 0.3;"></i>
                <p>Sua lista de compras está vazia.</p>
                <p style="font-size: 0.8rem;">Use os botões acima para gerar sugestões ou busque um produto no campo de adição rápida.</p>
            </div>`;
        if (badge) badge.style.display = 'none';
        if (totalEl) totalEl.textContent = 'R$ 0,00';
        if (shareBtn) shareBtn.style.display = 'none';
        if (countStatEl) countStatEl.textContent = '0 itens';
        if (totalStatEl) totalStatEl.textContent = 'R$ 0,00';
        if (catFilterWrapper) catFilterWrapper.style.display = 'none';

        const adjustBtn = document.getElementById('adjustToBudgetBtn');
        if (adjustBtn) adjustBtn.style.display = 'none';

        const budgetProgress = document.getElementById('cartBudgetProgress');
        const pctLabel = document.getElementById('budgetPctLabel');
        const remLabel = document.getElementById('budgetRemainingLabel');
        if (budgetProgress) budgetProgress.style.width = '0%';
        if (pctLabel) pctLabel.textContent = '0% do orçamento';
        if (remLabel) remLabel.textContent = '';
        return;
    }

    if (shareBtn) shareBtn.style.display = 'flex';

    // Calculate budget & accumulated totals
    const budgetInput = document.getElementById('cartBudgetInput');
    const targetBudget = parseFloat(budgetInput?.value) || 0;

    const weight = { 'Alta': 3, 'Média': 2, 'Baixa': 1 };
    const sortedGlobalItems = [...itemsKeys].sort((a, b) => {
        const prioA = getPriority(a);
        const prioB = getPriority(b);
        if (weight[prioB] !== weight[prioA]) return weight[prioB] - weight[prioA];
        return a.localeCompare(b);
    });

    let accumulated = 0;
    const exceedsBudget = {};
    let hasExceedingItems = false;

    sortedGlobalItems.forEach(name => {
        const item = shoppingCart[name];
        const cost = item.price * item.qty;
        if (targetBudget > 0 && accumulated + cost > targetBudget) {
            exceedsBudget[name] = true;
            hasExceedingItems = true;
        } else {
            exceedsBudget[name] = false;
        }
        accumulated += cost;
    });

    const adjustBtn = document.getElementById('adjustToBudgetBtn');
    if (adjustBtn) {
        adjustBtn.style.display = (targetBudget > 0 && hasExceedingItems) ? 'flex' : 'none';
    }

    // Render Category Filter Chips
    const presentCats = new Set(['Todos']);
    itemsKeys.forEach(name => presentCats.add(resolveCategory(name)));

    if (catFilterContainer && catFilterWrapper) {
        catFilterWrapper.style.display = 'block';
        catFilterContainer.innerHTML = '';
        presentCats.forEach(cat => {
            const chip = document.createElement('button');
            chip.className = 'cart-cat-chip' + (cat === cartActiveCatFilter ? ' active' : '');
            let labelText = cat;
            if (cat === 'Todos') {
                labelText = `Todos (${itemsKeys.length})`;
            } else {
                const countInCat = itemsKeys.filter(n => resolveCategory(n) === cat).length;
                labelText = `${cat} (${countInCat})`;
            }
            chip.textContent = labelText;
            const colorClass = getColorClassForCategory(cat);
            const categoryColor = getComputedStyle(document.documentElement).getPropertyValue(`--cat-${colorClass}`).trim() || '#3b82f6';
            if (cat !== 'Todos') chip.style.setProperty('--cat-accent', categoryColor);

            chip.addEventListener('click', () => {
                cartActiveCatFilter = cat;
                updateCartUI();
            });
            catFilterContainer.appendChild(chip);
        });
    }

    // Filter itemsKeys based on cartActiveCatFilter
    let filteredKeys = itemsKeys;
    if (cartActiveCatFilter !== 'Todos') {
        filteredKeys = itemsKeys.filter(name => resolveCategory(name) === cartActiveCatFilter);
    }

    // Calculate total summary stats for all items in cart
    itemsKeys.forEach(name => {
        const item = shoppingCart[name];
        totalItems += item.qty;
        totalPrice += (item.price * item.qty);
    });

    if (countStatEl) countStatEl.textContent = `${itemsKeys.length} prod (${totalItems} un)`;
    if (totalStatEl) totalStatEl.textContent = formatCurrency(totalPrice);
    if (badge) { badge.style.display = 'inline-block'; badge.textContent = totalItems; }
    if (totalEl) totalEl.textContent = formatCurrency(totalPrice);

    // Render Cart Items based on cartViewMode
    if (cartViewMode === 'category') {
        renderCartByCategory(filteredKeys, listContainer, exceedsBudget, weight);
    } else if (cartViewMode === 'priority') {
        renderCartByPriority(filteredKeys, listContainer, exceedsBudget, weight);
    } else {
        renderCartAlphabetical(filteredKeys, listContainer, exceedsBudget);
    }

    // Update Budget Progress Bar & Info Label
    const budgetProgress = document.getElementById('cartBudgetProgress');
    const pctLabel = document.getElementById('budgetPctLabel');
    const remLabel = document.getElementById('budgetRemainingLabel');
    if (budgetInput && budgetProgress) {
        const target = parseFloat(budgetInput.value) || 0;
        if (target > 0) {
            const rawPct = (totalPrice / target) * 100;
            const pct = Math.min(rawPct, 100);
            budgetProgress.style.width = pct + '%';
            if (totalPrice > target) {
                budgetProgress.style.background = 'linear-gradient(90deg, #f59e0b, #ef4444)';
                if (pctLabel) { pctLabel.textContent = `${rawPct.toFixed(0)}% do orçamento`; pctLabel.style.color = '#f87171'; }
                if (remLabel) { remLabel.textContent = `Excede: ${formatCurrency(totalPrice - target)}`; remLabel.style.color = '#f87171'; }
            } else {
                budgetProgress.style.background = rawPct > 80 ? 'linear-gradient(90deg, #3b82f6, #f59e0b)' : 'linear-gradient(90deg, #3b82f6, #10b981)';
                if (pctLabel) { pctLabel.textContent = `${rawPct.toFixed(0)}% do orçamento`; pctLabel.style.color = 'var(--text-secondary)'; }
                if (remLabel) { remLabel.textContent = `Saldo: ${formatCurrency(target - totalPrice)}`; remLabel.style.color = '#34d399'; }
            }
        } else {
            budgetProgress.style.width = '0%';
            if (pctLabel) pctLabel.textContent = 'Defina um orçamento acima';
            if (remLabel) remLabel.textContent = '';
        }
    }

    attachCartCardEventListeners();
}

function renderCartItemCard(name, isExceeded, categoryColor) {
    const item = shoppingCart[name];
    const priority = getPriority(name);

    // Calculate historical average
    const history = groupedProducts[name];
    let avgPrice = item.price;
    let diffBadge = '';

    if (history && history.length > 0) {
        const validPrices = history.map(h => h.price).filter(p => p > 0);
        if (validPrices.length > 0) {
            avgPrice = validPrices.reduce((a, b) => a + b, 0) / validPrices.length;
            if (avgPrice > 0) {
                const diffPct = ((item.price - avgPrice) / avgPrice) * 100;
                if (diffPct > 3) {
                    diffBadge = `<span class="cart-item-badge-diff up" title="Preço estimado ${diffPct.toFixed(0)}% acima da média">📈 +${diffPct.toFixed(0)}%</span>`;
                } else if (diffPct < -3) {
                    diffBadge = `<span class="cart-item-badge-diff down" title="Preço estimado ${Math.abs(diffPct).toFixed(0)}% abaixo da média">📉 -${Math.abs(diffPct).toFixed(0)}%</span>`;
                }
            }
        }
    }

    const card = document.createElement('div');
    card.className = `cart-item-card ${isExceeded ? 'exceeds-budget' : ''}`;
    card.style.setProperty('--item-accent', categoryColor);

    card.innerHTML = `
        <div class="cart-item-details">
            <div style="display:flex;align-items:center;gap:0.4rem;">
                <div class="cart-item-name" title="${name}">${name}</div>
                ${diffBadge}
            </div>
            ${getPriceAlertBadge(name, item.price)}
            <div class="cart-item-stats" style="align-items:center;margin-top:0.2rem;">
                <select class="cart-item-priority-select" data-name="${name}">
                    <option value="Alta" ${priority === 'Alta' ? 'selected' : ''}>🔴 Alta</option>
                    <option value="Média" ${priority === 'Média' ? 'selected' : ''}>🟡 Média</option>
                    <option value="Baixa" ${priority === 'Baixa' ? 'selected' : ''}>🟢 Baixa</option>
                </select>
                <span title="Preço unitário estim." style="margin-left:0.5rem;font-size:0.7rem;color:var(--text-secondary)">${formatCurrency(item.price)}/un</span>
                <span class="item-total-val" style="margin-left:auto;">${formatCurrency(item.price * item.qty)}</span>
            </div>
        </div>
        <div class="cart-qty-controls">
            <button class="cart-qty-btn dec-btn" data-name="${name}"><i class="ph ph-minus"></i></button>
            <span class="cart-qty-value">${item.qty}</span>
            <button class="cart-qty-btn inc-btn" data-name="${name}"><i class="ph ph-plus"></i></button>
        </div>
        <button class="cart-remove-item-btn" data-name="${name}" title="Remover da lista">
            <i class="ph ph-trash"></i>
        </button>
    `;
    return card;
}

function renderCartByCategory(filteredKeys, listContainer, exceedsBudget, weight) {
    const groupedCart = {};
    filteredKeys.forEach(name => {
        const cat = resolveCategory(name);
        if (!groupedCart[cat]) groupedCart[cat] = [];
        groupedCart[cat].push(name);
    });

    const categories = Object.keys(groupedCart).sort((a, b) => {
        if (a === 'Outros') return 1;
        if (b === 'Outros') return -1;
        return a.localeCompare(b);
    });

    categories.forEach(cat => {
        const colorClass = getColorClassForCategory(cat);
        const categoryColor = getComputedStyle(document.documentElement).getPropertyValue(`--cat-${colorClass}`).trim() || '#ef4444';

        let catQty = 0;
        let catTotal = 0;
        groupedCart[cat].forEach(name => {
            const item = shoppingCart[name];
            catQty += item.qty;
            catTotal += item.price * item.qty;
        });

        const header = document.createElement('div');
        header.className = 'cart-category-title';
        header.style.color = categoryColor;
        header.style.display = 'flex';
        header.style.justifyContent = 'space-between';
        header.style.alignItems = 'center';
        header.style.marginTop = '0.75rem';
        header.style.marginBottom = '0.35rem';

        header.innerHTML = `
            <span>${cat}</span>
            <span style="font-size: 0.8rem; font-weight: normal; opacity: 0.85;">
                ${groupedCart[cat].length} prod (${catQty} un) &bull; <strong>${formatCurrency(catTotal)}</strong>
            </span>
        `;
        listContainer.appendChild(header);

        groupedCart[cat].sort((a, b) => {
            const prioA = getPriority(a);
            const prioB = getPriority(b);
            if (weight[prioB] !== weight[prioA]) return weight[prioB] - weight[prioA];
            return a.localeCompare(b);
        });

        groupedCart[cat].forEach(name => {
            const card = renderCartItemCard(name, exceedsBudget[name], categoryColor);
            listContainer.appendChild(card);
        });
    });
}

function renderCartByPriority(filteredKeys, listContainer, exceedsBudget, weight) {
    const priorityGroups = { 'Alta': [], 'Média': [], 'Baixa': [] };
    filteredKeys.forEach(name => {
        const p = getPriority(name);
        if (!priorityGroups[p]) priorityGroups[p] = [];
        priorityGroups[p].push(name);
    });

    const prioConfig = [
        { key: 'Alta', label: '🔴 Alta Prioridade (Essenciais)', color: '#ef4444' },
        { key: 'Média', label: '🟡 Média Prioridade', color: '#f59e0b' },
        { key: 'Baixa', label: '🟢 Baixa Prioridade (Desejáveis)', color: '#10b981' }
    ];

    prioConfig.forEach(cfg => {
        const items = priorityGroups[cfg.key];
        if (!items || items.length === 0) return;

        let pQty = 0;
        let pTotal = 0;
        items.forEach(n => {
            pQty += shoppingCart[n].qty;
            pTotal += shoppingCart[n].price * shoppingCart[n].qty;
        });

        const header = document.createElement('div');
        header.className = 'cart-category-title';
        header.style.color = cfg.color;
        header.style.display = 'flex';
        header.style.justifyContent = 'space-between';
        header.style.alignItems = 'center';
        header.style.marginTop = '0.75rem';
        header.style.marginBottom = '0.35rem';

        header.innerHTML = `
            <span>${cfg.label}</span>
            <span style="font-size: 0.8rem; font-weight: normal; opacity: 0.85;">
                ${items.length} prod (${pQty} un) &bull; <strong>${formatCurrency(pTotal)}</strong>
            </span>
        `;
        listContainer.appendChild(header);

        items.sort((a, b) => a.localeCompare(b));
        items.forEach(name => {
            const cat = resolveCategory(name);
            const colorClass = getColorClassForCategory(cat);
            const categoryColor = getComputedStyle(document.documentElement).getPropertyValue(`--cat-${colorClass}`).trim() || cfg.color;
            const card = renderCartItemCard(name, exceedsBudget[name], categoryColor);
            listContainer.appendChild(card);
        });
    });
}

function renderCartAlphabetical(filteredKeys, listContainer, exceedsBudget) {
    const sorted = [...filteredKeys].sort((a, b) => a.localeCompare(b));
    sorted.forEach(name => {
        const cat = resolveCategory(name);
        const colorClass = getColorClassForCategory(cat);
        const categoryColor = getComputedStyle(document.documentElement).getPropertyValue(`--cat-${colorClass}`).trim() || '#3b82f6';
        const card = renderCartItemCard(name, exceedsBudget[name], categoryColor);
        listContainer.appendChild(card);
    });
}

function attachCartCardEventListeners() {
    document.querySelectorAll('.dec-btn').forEach(btn => {
        btn.addEventListener('click', (e) => updateCartQuantity(e.currentTarget.getAttribute('data-name'), -1));
    });
    document.querySelectorAll('.inc-btn').forEach(btn => {
        btn.addEventListener('click', (e) => updateCartQuantity(e.currentTarget.getAttribute('data-name'), 1));
    });
    document.querySelectorAll('.cart-item-priority-select').forEach(select => {
        select.addEventListener('change', (e) => {
            const name = e.currentTarget.getAttribute('data-name');
            const newPriority = e.currentTarget.value;
            setPriority(name, newPriority);
            updateCartUI();
        });
    });
    document.querySelectorAll('.cart-remove-item-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const name = e.currentTarget.getAttribute('data-name');
            delete shoppingCart[name];
            updateCartUI();
            if (typeof renderProducts === 'function' && document.getElementById('searchInput')) {
                renderProducts(document.getElementById('searchInput').value);
            }
        });
    });
}

function getCategory(name) {
    const simplifiedName = getSimplifiedName(name);
    const normalized = simplifiedName.toLowerCase().trim();

    if (CATEGORY_ALIASES[normalized]) {
        return CATEGORY_ALIASES[normalized];
    }

    const n = normalized;
    if (/\b(detergente|det\b|sabao|sabão|amaciante|agua sanit|água sanit|qboa|desinfetante|esponja|limpador|veja|alcool|álcool|lava roup|lav louc|saco lixo|sapon|comfort|downy|triex|lysoform|multiuso|cloro|naftalina)\b/.test(n)) return 'Limpeza';
    if (/\b(shampoo|condicionador|sabonete|creme dental|cd colgate|escova|desodorante|rexona|papel hig|absorvente|fralda|barbear|algodao|algodão|toalha umed|enxaguante|hidratante|dove|nivea|colgate|listerine|gillette|always)\b/.test(n)) return 'Higiene Pessoal';
    if (/\b(banana|maça|maçã|uva|pera|laranja|limao|limão|mamao|mamão|melancia|melao|melão|mexerica|morango|polpa|maracuj|abacate|fruta|kiwi|manga|tangerina|goiaba|ameixa|caju|coco|pêssego|abacaxi|ponkan|tâmara)\b/.test(n)) return 'Hortifruti - Frutas';
    if (/\b(tomate|cebola|alho|batata|cenoura|alface|couve|brocolis|brócolis|pimentao|pimentão|abobora|mandioca|repolho|salsa|cheiro verde|pepino|beterraba|chuchu|berinjela|quiabo|rucula|espinafre|coentro|cebolinha)\b/.test(n)) return 'Hortifruti - Legumes';
    if (/\b(frango|carne|bife|acem|alcatra|peito|coxa|file|filé|filezinho|peixe|linguica|linguiça|salsicha|porco|bacon|hamb|hambúrguer|patinho|costelinha|costela|burguer|tilapia|salmao|fraldinha|maminha|picanha|cupim|lagarto|lombo|pernil|bovino|suino|sassami|paleta|coxao|coxão|músculo|musculo|toscana|calabresa)\b/.test(n)) return 'Açougue';
    if (/\b(biscoito|bolacha|chocolate|choc|salgadinho|sorvete|doce|bombom|ruffles|achocolatado|cr avela|batata palha|balas|pirulito|chiclete|amendoim|pipoca|gelatina|pudim|wafer|paçoca|snack|nutella|ovomaltine|toddy|nescau|cookies|oreo)\b/.test(n)) return 'Doces & Snacks';
    if (/\b(leite|queijo|mussarela|presunto|mortadela|manteiga|margarina|iogurte|requeijao|requeijão|danone|cream cheese|creme de leite|leite condensado|ovos|ovo|salame|provolone|parmesao|coalho|ricota|frios|laticinio|cheddar|minas)\b/.test(n)) return 'Laticínios & Frios';
    if (/\b(arroz|feijao|feijão|macarrao|macarrão|massas|oleo|óleo|azeite|sal|acucar|açúcar|cafe|café|farinha|milho|flocao|extrato|molho|shoyu|ervilha|amido|maizena|aveia|farofa|tapioca|ketchup|maionese|mostarda|barbecue|sal|tempero|cappuccino)\b/.test(n)) return 'Mercearia Básica';
    if (/\b(cerveja|refrigerante|suco|tampico|agua|água|vinho|vodka|coca|coca-cola|sprite|guarana|guaraná|pepsi|fanta|heineken|energetico|energético|gin|whisky|tererê)\b/.test(n)) return 'Bebidas';
    if (/\b(pao|pão|torrada|bolo|lasanha|pizza|esfiha|salgado|torta|pao de queijo|pão de queijo|pão francês|pão de forma)\b/.test(n)) return 'Padaria';
    if (/\b(papel alumínio|filme pvc|papel toalha|sacola|filtro|guardanapo|pilha|bateria|lampada|lâmpada|fosforo|fósforo|vela|carvao|carvão|espeto|grelha|pote|vasilha|lixeira|pacote diversos)\b/.test(n)) return 'Utilidades';

    return 'Outros';
}

function shareViaWhatsApp() {
    const itemsKeys = Object.keys(shoppingCart);
    if (itemsKeys.length === 0) return;

    let totalPrice = 0;

    // Agrupar itens por categoria
    const groupedCart = {};
    itemsKeys.forEach(name => {
        const cat = resolveCategory(name);
        if (!groupedCart[cat]) groupedCart[cat] = [];
        groupedCart[cat].push(name);
    });

    let text = "🛒 *Lista da Feira Certa*\n\n";

    // Ordenar categorias colocando "Outros" no final
    const categories = Object.keys(groupedCart).sort((a, b) => {
        if (a === 'Outros') return 1;
        if (b === 'Outros') return -1;
        return a.localeCompare(b);
    });

    categories.forEach(cat => {
        text += `*🛍 ${cat}*\n`;

        groupedCart[cat].forEach(name => {
            const item = shoppingCart[name];
            totalPrice += (item.price * item.qty);

            // Calcula o preço médio do produto
            let avgPriceText = '';
            if (groupedProducts && groupedProducts[name]) {
                const history = groupedProducts[name];
                let sum = 0;
                let count = 0;
                history.forEach(h => {
                    if (h.price > 0) { sum += h.price; count++; }
                });
                if (count > 0) {
                    const avgPrice = sum / count;
                    avgPriceText = ` - Média: ${formatCurrency(avgPrice)}`;
                }
            }

            text += `• ${item.qty}x ${name}${avgPriceText}\n`;
        });
        text += `\n`; // Linha em branco para separar as categorias
    });

    text += `💰 *Estimativa:* ${formatCurrency(totalPrice)}`;

    const encodedText = encodeURIComponent(text);
    const url = `https://api.whatsapp.com/send?text=${encodedText}`;

    // Tentar copiar o texto inteiro para a área de transferência primeiro (evita o problema se o link falhar ao carregar no celular devido ao limite de caracteres)
    if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(text).then(() => {
            setStatus("Lista grande copiada! Redirecionando para o WhatsApp...");
            window.open(url, '_blank');
        }).catch(err => {
            window.open(url, '_blank');
        });
    } else {
        window.open(url, '_blank');
    }
}

function openModal(productName) {
    const history = groupedProducts[productName];
    const chartHistory = [...history].sort((a, b) => a.datetime - b.datetime);

    document.getElementById('modalTitle').textContent = productName;

    // Stats pills
    const statsRow = document.getElementById('chartStatsRow');
    if (statsRow) {
        const prices = history.map(h => h.price).filter(p => p > 0);
        const minP = Math.min(...prices);
        const maxP = Math.max(...prices);
        const avgP = prices.reduce((a, b) => a + b, 0) / prices.length;
        const sorted = [...history].sort((a, b) => a.datetime - b.datetime);
        const firstP = sorted[0].price;
        const lastP = sorted[sorted.length - 1].price;
        const varPct = firstP > 0 ? ((lastP - firstP) / firstP * 100).toFixed(1) : 0;
        const varClass = varPct > 0 ? 'up' : 'down';
        const varSign = varPct > 0 ? '+' : '';
        statsRow.innerHTML = `
            <div class="chart-stat-pill">⏱ <span>${history.length} compras</span></div>
            <div class="chart-stat-pill">Mín: <strong>${formatCurrency(minP)}</strong></div>
            <div class="chart-stat-pill">Méd: <strong>${formatCurrency(avgP)}</strong></div>
            <div class="chart-stat-pill">Máx: <strong>${formatCurrency(maxP)}</strong></div>
            <div class="chart-stat-pill ${varClass}">Variação: <strong>${varSign}${varPct}%</strong></div>
        `;
    }
    // Setup Chart
    const ctx = document.getElementById('priceChart').getContext('2d');

    if (currentChart) {
        currentChart.destroy();
    }

    const labels = chartHistory.map(h => {
        let abbr = h.market ? h.market.split(' ')[0] : 'Mercado';
        return `${h.date} (${abbr})`;
    });
    const dataPoints = chartHistory.map(h => h.price);

    currentChart = new Chart(ctx, {
        type: 'line',
        data: {
            labels: labels,
            datasets: [{
                label: 'Valor (R$)',
                data: dataPoints,
                borderColor: '#3b82f6',
                backgroundColor: 'rgba(59, 130, 246, 0.2)',
                borderWidth: 2,
                tension: 0.3,
                pointBackgroundColor: '#10b981',
                pointRadius: 5,
                fill: true
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                y: {
                    beginAtZero: true,
                    grid: { color: 'rgba(255,255,255,0.1)' },
                    ticks: { color: '#94a3b8' }
                },
                x: {
                    grid: { display: false },
                    ticks: { color: '#94a3b8' }
                }
            },
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        label: function (context) {
                            return formatCurrency(context.raw);
                        }
                    }
                }
            }
        }
    });

    // Populate List
    const listContainer = document.getElementById('modalHistoryList');
    listContainer.innerHTML = '';

    // Sort descending for list
    const listHistory = [...history].sort((a, b) => b.datetime - a.datetime);

    listHistory.forEach(h => {
        const item = document.createElement('div');
        item.className = 'history-item';
        item.innerHTML = `
            <div>
                <div class="history-market">${h.market || 'Desconhecido'} <span style="font-weight:normal;font-size:0.8rem">- ${h.unit}${(() => { const nm = extractUnitMeasurement(h.originalName, h.unit, h.price); return nm ? ' (' + nm.label + ')' : ''; })()}</span></div>
                <div class="history-date">${h.date}</div>
            </div>
            <div class="history-price">${formatCurrency(h.price)}</div>
        `;
        listContainer.appendChild(item);
    });

    document.getElementById('chartModal').classList.add('active');
}

function closeModal() {
    document.getElementById('chartModal').classList.remove('active');
}

function openEditModal(name) {
    const history = groupedProducts[name];
    const originals = history ? [...new Set(history.map(h => h.originalName))].filter(o => o) : [name];

    document.getElementById('editOriginalName').value = name;

    const currentCat = resolveCategory(name);
    const selectCat = document.getElementById('editCategory');

    let optionExists = Array.from(selectCat.options).some(opt => opt.value === currentCat);
    if (!optionExists) {
        selectCat.add(new Option(currentCat, currentCat));
    }
    selectCat.value = currentCat;

    const currentPriority = getPriority(name);
    const selectPriority = document.getElementById('editPriority');
    if (selectPriority) selectPriority.value = currentPriority;

    const targetPriceInput = document.getElementById('editTargetPrice');
    if (targetPriceInput) {
        const tp = getTargetPrice(name);
        targetPriceInput.value = tp > 0 ? tp.toFixed(2) : '';
    }

    document.getElementById('editModal').classList.add('active');

    document.getElementById('saveEditBtn').onclick = () => saveProductEdit(name, originals);
}

function saveProductEdit(currentName, originalNames) {
    const customCat = document.getElementById('editCategory').value;
    const customPriority = document.getElementById('editPriority').value;
    const rawTarget = parseFloat(document.getElementById('editTargetPrice')?.value);
    const targetPrice = (!isNaN(rawTarget) && rawTarget > 0) ? rawTarget : 0;

    originalNames.forEach(orig => {
        if (!itemOverrides[orig]) itemOverrides[orig] = {};
        delete itemOverrides[orig].customName;
        itemOverrides[orig].customCategory = customCat;
        itemOverrides[orig].customPriority = customPriority;
        if (targetPrice > 0) {
            itemOverrides[orig].targetPrice = targetPrice;
        } else {
            delete itemOverrides[orig].targetPrice;
        }
    });

    localStorage.setItem('feiraCertaOverrides', JSON.stringify(itemOverrides));

    document.getElementById('editModal').classList.remove('active');

    // Reprocessar toda a lista com as novas classificações
    processData(marketData, true);
    updateCartUI();
    setStatus("Categoria e prioridade atualizadas com sucesso!");
}

let financeChartInstance = null;

function updateFinanceDashboard() {
    const section = document.getElementById('financeSection');
    const listEl = document.getElementById('inflationList');
    const ctx = document.getElementById('financeChart');
    if (!section || !listEl || !ctx) return;

    if (Object.keys(groupedProducts).length === 0) {
        section.style.display = 'none';
        return;
    }

    section.style.display = 'grid';

    // Calculate monthly expenses
    const monthlyExpenses = {};
    const inflationData = [];

    Object.keys(groupedProducts).forEach(name => {
        const history = groupedProducts[name];

        // Expense sum
        history.forEach(h => {
            if (h.datetime && !isNaN(h.datetime)) {
                const mKey = `${h.datetime.getFullYear()}-${String(h.datetime.getMonth() + 1).padStart(2, '0')}`;
                if (!monthlyExpenses[mKey]) monthlyExpenses[mKey] = 0;
                monthlyExpenses[mKey] += (h.price * h.qty);
            }
        });

        // Inflation calculation
        if (history.length > 1) {
            const sorted = [...history].sort((a, b) => a.datetime - b.datetime);
            const latest = sorted[sorted.length - 1].price;

            let sumOld = 0;
            let cntOld = 0;
            for (let i = 0; i < sorted.length - 1; i++) {
                if (sorted[i].price > 0) {
                    sumOld += sorted[i].price;
                    cntOld++;
                }
            }
            if (cntOld > 0) {
                const avgOld = sumOld / cntOld;
                if (avgOld > 0 && latest > avgOld) {
                    const diffPct = ((latest - avgOld) / avgOld) * 100;
                    if (diffPct > 5) { // Only highlight if increased more than 5%
                        inflationData.push({
                            name: name,
                            pct: diffPct,
                            oldPrice: avgOld,
                            newPrice: latest
                        });
                    }
                }
            }
        }
    });

    // Sort and render inflation list
    inflationData.sort((a, b) => b.pct - a.pct);
    listEl.innerHTML = '';
    const topInflation = inflationData.slice(0, 10); // top 10 vilões

    if (topInflation.length === 0) {
        listEl.innerHTML = '<div style="color:var(--text-secondary); font-size:0.85rem; padding:1rem; text-align:center;">Nenhum aumento de preço detectado! 😊</div>';
    } else {
        topInflation.forEach(item => {
            listEl.innerHTML += `
                <div class="inflation-item">
                    <div class="inflation-item-info">
                        <h4 title="${item.name}">${item.name}</h4>
                        <p>Média: ${formatCurrency(item.oldPrice)} ➔ Atual: <strong>${formatCurrency(item.newPrice)}</strong></p>
                    </div>
                    <div class="inflation-badge">+${item.pct.toFixed(0)}%</div>
                </div>
            `;
        });
    }

    // Sort and render chart
    const sortedMonths = Object.keys(monthlyExpenses).sort();
    const labels = [];
    const data = [];

    sortedMonths.forEach(m => {
        const [yy, mm] = m.split('-');
        labels.push(`${mm}/${yy}`);
        data.push(monthlyExpenses[m]);
    });

    if (financeChartInstance) {
        financeChartInstance.destroy();
    }

    financeChartInstance = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: labels,
            datasets: [{
                label: 'Gastos (R$)',
                data: data,
                backgroundColor: 'rgba(99, 102, 241, 0.8)',
                borderRadius: 4,
                borderWidth: 0
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false }
            },
            scales: {
                y: {
                    beginAtZero: true,
                    grid: { color: 'rgba(255, 255, 255, 0.05)' },
                    ticks: { color: '#a1a1aa' }
                },
                x: {
                    grid: { display: false },
                    ticks: { color: '#a1a1aa' }
                }
            }
        }
    });
}

// Render category spending breakdown no dashboard
function renderCategorySpending() {
    const section = document.getElementById('categorySpendingSection');
    const grid = document.getElementById('categorySpendingGrid');
    if (!section || !grid || Object.keys(groupedProducts).length === 0) return;

    const todayMs = Date.now();
    const cutoffMs = todayMs - (DATA_CUTOFF_MONTHS * 30.44 * 24 * 60 * 60 * 1000);

    const catTotals = {};
    const catCounts = {};

    Object.keys(groupedProducts).forEach(name => {
        const cat = resolveCategory(name);
        groupedProducts[name].forEach(h => {
            if (h.datetime && !isNaN(h.datetime) && h.datetime.getTime() >= cutoffMs) {
                if (!catTotals[cat]) { catTotals[cat] = 0; catCounts[cat] = 0; }
                catTotals[cat] += h.price * h.qty;
                catCounts[cat]++;
            }
        });
    });

    const cats = Object.keys(catTotals).sort((a, b) => catTotals[b] - catTotals[a]);
    if (cats.length === 0) { section.style.display = 'none'; return; }

    const maxVal = catTotals[cats[0]];
    section.style.display = 'block';
    grid.innerHTML = '';

    const colorMap = {
        hortifruti: '#22c55e', acougue: '#ef4444', limpeza: '#3b82f6',
        higiene: '#d946ef', laticinios: '#eab308', mercearia: '#f97316',
        bebidas: '#0ea5e9', doces: '#ec4899', padaria: '#f59e0b',
        utilidades: '#8b5cf6', outros: '#a1a1aa'
    };

    cats.slice(0, 10).forEach(cat => {
        const colorKey = getColorClassForCategory(cat);
        const color = colorMap[colorKey] || '#6366f1';
        const pct = Math.round((catTotals[cat] / maxVal) * 100);
        const card = document.createElement('div');
        card.className = 'cat-spend-card';
        card.style.setProperty('--card-accent', color);
        card.innerHTML = `
            <div class="cat-spend-name">${cat}</div>
            <div class="cat-spend-value">${formatCurrency(catTotals[cat])}</div>
            <div class="cat-spend-bar-bg"><div class="cat-spend-bar-fill" style="width:${pct}%"></div></div>
            <div class="cat-spend-count">${catCounts[cat]} compras &bull; ${DATA_CUTOFF_MONTHS} meses</div>
        `;
        grid.appendChild(card);
    });
}

// ============================================================
//  CALENDÁRIO DE COMPRAS
// ============================================================
let calendarYear = new Date().getFullYear();
let calendarMonth = new Date().getMonth(); // 0-indexed

const MONTH_NAMES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
    'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

const CAT_COLOR_MAP = {
    hortifruti: '#22c55e', acougue: '#ef4444', limpeza: '#3b82f6',
    higiene: '#d946ef', laticinios: '#eab308', mercearia: '#f97316',
    bebidas: '#0ea5e9', doces: '#ec4899', padaria: '#f59e0b',
    utilidades: '#8b5cf6', outros: '#a1a1aa'
};

function initCalendar() {
    const section = document.getElementById('calendarSection');
    if (!section) return;
    section.style.display = 'block';

    document.getElementById('calPrevBtn').addEventListener('click', () => {
        calendarMonth--;
        if (calendarMonth < 0) { calendarMonth = 11; calendarYear--; }
        renderCalendar();
    });
    document.getElementById('calNextBtn').addEventListener('click', () => {
        calendarMonth++;
        if (calendarMonth > 11) { calendarMonth = 0; calendarYear++; }
        renderCalendar();
    });
    document.getElementById('calCloseDetail').addEventListener('click', () => {
        document.getElementById('calendarDayDetail').style.display = 'none';
    });
    renderCalendar();
}

function buildDayMap() {
    // dayMap[YYYY-MM-DD] = [ {name, price, market, cat} ]
    const dayMap = {};
    Object.keys(groupedProducts).forEach(name => {
        const cat = resolveCategory(name);
        groupedProducts[name].forEach(h => {
            if (!h.datetime || isNaN(h.datetime)) return;
            const key = h.datetime.toISOString().slice(0, 10);
            if (!dayMap[key]) dayMap[key] = [];
            dayMap[key].push({ name, price: h.price, qty: h.qty, market: h.market, cat });
        });
    });
    return dayMap;
}

function renderCalendar() {
    const grid = document.getElementById('calendarGrid');
    const title = document.getElementById('calMonthTitle');
    const label = document.getElementById('calendarMonthLabel');
    if (!grid) return;

    title.textContent = `${MONTH_NAMES[calendarMonth]} ${calendarYear}`;
    const today = new Date();
    const isCurrentMonth = calendarYear === today.getFullYear() && calendarMonth === today.getMonth();
    label.textContent = isCurrentMonth ? 'Mês atual' : '';

    const dayMap = buildDayMap();
    const firstDay = new Date(calendarYear, calendarMonth, 1).getDay(); // 0=Sun
    const daysInMonth = new Date(calendarYear, calendarMonth + 1, 0).getDate();

    grid.innerHTML = '';
    const weekdays = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
    weekdays.forEach(d => {
        const el = document.createElement('div');
        el.className = 'cal-weekday';
        el.textContent = d;
        grid.appendChild(el);
    });

    // Empty cells before first day
    for (let i = 0; i < firstDay; i++) {
        const el = document.createElement('div');
        el.className = 'cal-day empty';
        grid.appendChild(el);
    }

    for (let d = 1; d <= daysInMonth; d++) {
        const dateKey = `${calendarYear}-${String(calendarMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const purchases = dayMap[dateKey] || [];
        const isToday = isCurrentMonth && d === today.getDate();

        const cell = document.createElement('div');
        cell.className = 'cal-day' + (purchases.length > 0 ? ' has-purchase' : '') + (isToday ? ' today' : '');

        const numEl = document.createElement('span');
        numEl.className = 'cal-day-num';
        numEl.textContent = d;
        cell.appendChild(numEl);

        if (purchases.length > 0) {
            const dots = document.createElement('div');
            dots.className = 'cal-day-dots';
            // Unique cats, max 4 dots
            const cats = [...new Set(purchases.map(p => getColorClassForCategory(p.cat)))].slice(0, 4);
            cats.forEach(c => {
                const dot = document.createElement('span');
                dot.className = 'cal-dot';
                dot.style.background = CAT_COLOR_MAP[c] || '#6366f1';
                dots.appendChild(dot);
            });
            cell.appendChild(dots);

            cell.addEventListener('click', () => showDayDetail(dateKey, purchases));
        }

        grid.appendChild(cell);
    }
}

function showDayDetail(dateKey, purchases) {
    const detail = document.getElementById('calendarDayDetail');
    const list = document.getElementById('calDetailList');
    const dateEl = document.getElementById('calDetailDate');

    const [y, m, d] = dateKey.split('-');

    // Agrupar compras pelo nome do produto + mercado + preço para somar a quantidade e evitar repetições
    const groupedPurchases = {};
    purchases.forEach(p => {
        const key = `${p.name}_${p.market || ''}_${p.price}`;
        if (!groupedPurchases[key]) {
            groupedPurchases[key] = { ...p };
        } else {
            groupedPurchases[key].qty += p.qty;
        }
    });

    const uniquePurchases = Object.values(groupedPurchases);

    dateEl.textContent = `${d}/${m}/${y} — ${uniquePurchases.length} item(ns) distinto(s)`;

    list.innerHTML = '';
    const sorted = uniquePurchases.sort((a, b) => a.cat.localeCompare(b.cat) || a.name.localeCompare(b.name));
    sorted.forEach(p => {
        const item = document.createElement('div');
        item.className = 'cal-detail-item';
        item.innerHTML = `
            <div>
                <div class="cal-detail-item-name" title="${p.name}">${p.name}</div>
                <div class="cal-detail-item-market">${p.market || ''}</div>
            </div>
            <div class="cal-detail-item-price">${formatCurrency(p.price)}<span style="font-weight:400;color:var(--text-secondary);font-size:0.72rem"> ×${p.qty}</span></div>
        `;
        list.appendChild(item);
    });

    detail.style.display = 'block';
    detail.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

// ============================================================
//  MODO FAZER FEIRA
// ============================================================
let ffState = {}; // { itemName: 'pending' | 'checked' | 'not-found' }
let ffActiveCat = 'Todos';
let ffHideChecked = false;

function openFazerFeira() {
    const overlay = document.getElementById('fazerFeiraOverlay');
    if (!overlay) return;

    if (Object.keys(shoppingCart).length === 0) {
        setStatus('⚠️ Sua lista está vazia. Gere uma lista antes de fazer a feira.', true);
        return;
    }

    // Init state
    ffState = {};
    Object.keys(shoppingCart).forEach(name => { ffState[name] = 'pending'; });

    // Budget display
    const budget = parseFloat(document.getElementById('cartBudgetInput')?.value) || 0;
    const budgetEl = document.getElementById('ffBudgetDisplay');
    if (budgetEl) budgetEl.textContent = budget > 0 ? `Orçamento: ${formatCurrency(budget)}` : '';

    ffActiveCat = 'Todos';
    ffHideChecked = false;

    // Reset visibility toggle button
    const toggleBtn = document.getElementById('ffToggleCheckedBtn');
    if (toggleBtn) {
        toggleBtn.innerHTML = '<i class="ph ph-eye"></i>';
        toggleBtn.classList.remove('active');
        toggleBtn.title = "Ocultar itens comprados";
    }

    const listEl = document.getElementById('ffList');
    if (listEl) {
        listEl.classList.remove('hide-checked');
    }

    const ffSearchInput = document.getElementById('ffSearchInput');
    const ffSearchClearBtn = document.getElementById('ffSearchClearBtn');
    if (ffSearchInput) ffSearchInput.value = '';
    if (ffSearchClearBtn) ffSearchClearBtn.style.display = 'none';

    // Inicializar campo do local/mercado
    const ffMarketInput = document.getElementById('ffMarketInput');
    if (ffMarketInput) ffMarketInput.value = '';

    renderFFCategoryFilter();
    renderFFList();
    updateFFProgress();

    overlay.classList.add('active');
    document.body.style.overflow = 'hidden';
}

function closeFazerFeira() {
    const overlay = document.getElementById('fazerFeiraOverlay');
    if (overlay) overlay.classList.remove('active');
    document.body.style.overflow = '';
}

function renderFFCategoryFilter() {
    const container = document.getElementById('ffCategoryFilter');
    if (!container) return;

    const cats = new Set(['Todos']);
    Object.keys(shoppingCart).forEach(name => cats.add(resolveCategory(name)));

    container.innerHTML = '';
    cats.forEach(cat => {
        const btn = document.createElement('button');
        btn.className = 'ff-cat-chip' + (cat === ffActiveCat ? ' active' : '');
        btn.dataset.category = cat;

        let text = cat;
        if (cat === 'Todos') {
            const total = Object.keys(shoppingCart).length;
            const checked = Object.values(ffState).filter(s => s === 'checked').length;
            text = `Todos (${checked}/${total})`;
        } else {
            const itemsInCat = Object.keys(shoppingCart).filter(name => resolveCategory(name) === cat);
            const total = itemsInCat.length;
            const checked = itemsInCat.filter(name => ffState[name] === 'checked').length;
            text = `${cat} (${checked}/${total})`;
        }
        btn.textContent = text;

        btn.addEventListener('click', () => {
            ffActiveCat = cat;
            container.querySelectorAll('.ff-cat-chip').forEach(b => b.classList.toggle('active', b.dataset.category === cat));
            renderFFList();
        });
        container.appendChild(btn);
    });
}

function updateFFCategoryBadges() {
    const container = document.getElementById('ffCategoryFilter');
    if (!container) return;

    container.querySelectorAll('.ff-cat-chip').forEach(btn => {
        const cat = btn.dataset.category;
        let text = cat;
        if (cat === 'Todos') {
            const total = Object.keys(shoppingCart).length;
            const checked = Object.values(ffState).filter(s => s === 'checked').length;
            text = `Todos (${checked}/${total})`;
        } else {
            const itemsInCat = Object.keys(shoppingCart).filter(name => resolveCategory(name) === cat);
            const total = itemsInCat.length;
            const checked = itemsInCat.filter(name => ffState[name] === 'checked').length;
            text = `${cat} (${checked}/${total})`;
        }
        btn.textContent = text;
    });
}

function renderFFList() {
    const list = document.getElementById('ffList');
    if (!list) return;
    list.innerHTML = '';

    // Apply the current state of hide-checked to the list element
    list.classList.toggle('hide-checked', ffHideChecked);

    const searchQuery = document.getElementById('ffSearchInput')?.value.toLowerCase().trim() || '';

    // Group by category
    const grouped = {};
    Object.keys(shoppingCart).forEach(name => {
        const cat = resolveCategory(name);
        if (ffActiveCat !== 'Todos' && cat !== ffActiveCat) return;

        // Filter by search query
        if (searchQuery && !name.toLowerCase().includes(searchQuery) && !cat.toLowerCase().includes(searchQuery)) return;

        if (!grouped[cat]) grouped[cat] = [];
        grouped[cat].push(name);
    });

    const cats = Object.keys(grouped).sort();
    cats.forEach(cat => {
        const header = document.createElement('div');
        header.className = 'ff-cat-header';
        header.textContent = cat;
        list.appendChild(header);

        // Ordenar itens por ordem alfabética para manter a lista estável ao marcar itens
        grouped[cat].sort((a, b) => a.localeCompare(b));

        grouped[cat].forEach(name => {
            const item = shoppingCart[name];
            const state = ffState[name] || 'pending';
            const colorKey = getColorClassForCategory(cat);
            const color = CAT_COLOR_MAP[colorKey] || '#6366f1';

            const el = document.createElement('div');
            el.className = `ff-item ${state !== 'pending' ? state : ''}`;
            el.style.setProperty('--item-col', color);
            el.dataset.name = name;

            const checkIcon = state === 'checked' ? '<i class="ph ph-check"></i>'
                : state === 'not-found' ? '<i class="ph ph-x"></i>' : '';

            el.innerHTML = `
                <div class="ff-check-circle">${checkIcon}</div>
                <div class="ff-item-info">
                    <div class="ff-item-name" title="${name}">${name}</div>
                    <div class="ff-item-meta">${cat}</div>
                    <div class="ff-item-alert">${getPriceAlertBadge(name, item.price)}</div>
                </div>
                <div class="ff-item-right">
                    <div class="ff-item-price-wrapper">
                        <span style="font-size:0.75rem; font-weight:700; color:rgba(45,212,191,0.6)">R$</span>
                        <input type="number" step="0.01" inputmode="decimal" class="ff-item-price-input" value="${item.price.toFixed(2)}" data-name="${name}">
                    </div>
                    <div class="ff-item-qty">Qtd: ${item.qty}</div>
                    <button class="ff-notfound-btn" data-name="${name}">Não achei</button>
                </div>
            `;

            // Click no input de preço - impedir marcar item como comprado
            const priceInput = el.querySelector('.ff-item-price-input');
            const alertSlot = el.querySelector('.ff-item-alert');
            priceInput.addEventListener('click', (e) => {
                e.stopPropagation();
            });
            const handlePriceChange = (e) => {
                const newPrice = parseFloat(e.target.value) || 0;
                shoppingCart[name].price = newPrice;
                if (alertSlot) alertSlot.innerHTML = getPriceAlertBadge(name, newPrice);
                updateFFProgress();
            };
            priceInput.addEventListener('change', handlePriceChange);
            priceInput.addEventListener('input', handlePriceChange);

            // Click principal = marcar como checked / volta para pending (em-lugar)
            el.addEventListener('click', (e) => {
                if (e.target.closest('.ff-notfound-btn') || e.target.closest('.ff-item-price-input')) return;

                const cur = ffState[name];
                const nextState = cur === 'checked' ? 'pending' : 'checked';
                ffState[name] = nextState;

                // Atualizar classes e ícones diretamente na DOM para evitar layout shifts
                el.className = `ff-item ${nextState !== 'pending' ? nextState : ''}`;
                const checkCircle = el.querySelector('.ff-check-circle');
                if (checkCircle) {
                    checkCircle.innerHTML = nextState === 'checked' ? '<i class="ph ph-check"></i>' : '';
                }

                // Feedback Háptico/Vibração
                if (navigator.vibrate) navigator.vibrate(15);

                updateFFProgress();
                updateFFCategoryBadges();
            });

            // Botão não encontrei (em-lugar)
            el.querySelector('.ff-notfound-btn').addEventListener('click', (e) => {
                e.stopPropagation();

                const cur = ffState[name];
                const nextState = cur === 'not-found' ? 'pending' : 'not-found';
                ffState[name] = nextState;

                // Atualizar classes e ícones diretamente na DOM para evitar layout shifts
                el.className = `ff-item ${nextState !== 'pending' ? nextState : ''}`;
                const checkCircle = el.querySelector('.ff-check-circle');
                if (checkCircle) {
                    checkCircle.innerHTML = nextState === 'not-found' ? '<i class="ph ph-x"></i>' : '';
                }

                // Feedback Háptico/Vibração
                if (navigator.vibrate) navigator.vibrate(15);

                updateFFProgress();
                updateFFCategoryBadges();
            });

            list.appendChild(el);
        });
    });
}

function updateFFProgress() {
    const total = Object.keys(ffState).length;
    const checked = Object.values(ffState).filter(s => s === 'checked').length;
    const notFound = Object.values(ffState).filter(s => s === 'not-found').length;

    const pct = total > 0 ? Math.round((checked / total) * 100) : 0;

    document.getElementById('ffProgressText').textContent = `${checked} de ${total} itens marcados`;
    document.getElementById('ffProgressBar').style.width = pct + '%';
    document.getElementById('ffCheckedCount').textContent = `${checked} marcados`;
    document.getElementById('ffNotFoundCount').textContent = `${notFound} não enc.`;

    // Running total — soma só dos checked com os preços atualizados
    let running = 0;
    Object.keys(ffState).forEach(name => {
        if (ffState[name] === 'checked' && shoppingCart[name]) {
            running += shoppingCart[name].price * shoppingCart[name].qty;
        }
    });
    document.getElementById('ffRunningTotal').textContent = formatCurrency(running);
}

function finishFazerFeira() {
    const checked = Object.values(ffState).filter(s => s === 'checked').length;
    const notFound = Object.values(ffState).filter(s => s === 'not-found').length;
    const total = Object.keys(ffState).length;

    if (checked === 0) {
        setStatus("⚠️ Nenhum item foi marcado como comprado. Feira finalizada sem salvar.", true);
        closeFazerFeira();
        return;
    }

    let running = 0;
    const newItemsToSave = [];
    const rawToday = new Date();
    const formattedDate = `${String(rawToday.getDate()).padStart(2, '0')}/${String(rawToday.getMonth() + 1).padStart(2, '0')}/${rawToday.getFullYear()}`;

    const marketName = document.getElementById('ffMarketInput')?.value.trim() || 'Supermercado';

    Object.keys(ffState).forEach(name => {
        if (ffState[name] === 'checked' && shoppingCart[name]) {
            const item = shoppingCart[name];
            running += item.price * item.qty;

            let originalName = name;
            let unit = 'un';
            if (groupedProducts[name] && groupedProducts[name][0]) {
                originalName = groupedProducts[name][0].originalName;
                unit = groupedProducts[name][0].unit || 'un';
            }

            newItemsToSave.push({
                product: originalName,
                market: marketName,
                price: item.price,
                qty: item.qty,
                unit: unit,
                date: formattedDate
            });
        }
    });

    const feiraType = document.getElementById('ffTypeSelect')?.value || 'Mensal';

    if (confirm(`🎉 Deseja finalizar a Feira ${feiraType} e salvar estas ${newItemsToSave.length} compras no histórico de preços?\n\nTotal real: ${formatCurrency(running)} no local "${marketName}"`)) {
        let userPurchases = JSON.parse(localStorage.getItem('feiraCertaUserPurchases')) || [];
        userPurchases = userPurchases.concat(newItemsToSave);
        localStorage.setItem('feiraCertaUserPurchases', JSON.stringify(userPurchases));

        // Limpar o carrinho
        shoppingCart = {};
        updateCartUI();

        // Reprocessar dados (incluir compras salvas no painel e estatísticas)
        processData(marketData, true);

        closeFazerFeira();
        setStatus(`🎉 Feira ${feiraType} finalizada com sucesso! ${checked} itens salvos. Total: ${formatCurrency(running)}`);
    } else {
        if (confirm("Deseja fechar o modo Fazer Feira sem salvar no histórico?")) {
            closeFazerFeira();
        }
    }
}

// Wire up fazer feira events after DOM loads
document.addEventListener('DOMContentLoaded', () => {
    const navFazerFeiraBtn = document.getElementById('navFazerFeiraBtn');
    if (navFazerFeiraBtn) navFazerFeiraBtn.addEventListener('click', (e) => { e.preventDefault(); openFazerFeira(); });

    const ffCloseBtn = document.getElementById('ffCloseBtn');
    if (ffCloseBtn) ffCloseBtn.addEventListener('click', closeFazerFeira);

    const ffFinishBtn = document.getElementById('ffFinishBtn');
    if (ffFinishBtn) ffFinishBtn.addEventListener('click', finishFazerFeira);

    const ffToggleCheckedBtn = document.getElementById('ffToggleCheckedBtn');
    if (ffToggleCheckedBtn) {
        ffToggleCheckedBtn.addEventListener('click', () => {
            ffHideChecked = !ffHideChecked;
            const ffListEl = document.getElementById('ffList');
            if (ffListEl) {
                ffListEl.classList.toggle('hide-checked', ffHideChecked);
            }
            ffToggleCheckedBtn.classList.toggle('active', ffHideChecked);
            ffToggleCheckedBtn.innerHTML = ffHideChecked ? '<i class="ph ph-eye-slash"></i>' : '<i class="ph ph-eye"></i>';
            ffToggleCheckedBtn.title = ffHideChecked ? "Mostrar itens comprados" : "Ocultar itens comprados";
        });
    }

    const ffSearchInput = document.getElementById('ffSearchInput');
    const ffSearchClearBtn = document.getElementById('ffSearchClearBtn');
    if (ffSearchInput) {
        ffSearchInput.addEventListener('input', () => {
            if (ffSearchClearBtn) {
                ffSearchClearBtn.style.display = ffSearchInput.value ? 'block' : 'none';
            }
            renderFFList();
        });
    }
    if (ffSearchClearBtn) {
        ffSearchClearBtn.addEventListener('click', () => {
            ffSearchInput.value = '';
            ffSearchClearBtn.style.display = 'none';
            renderFFList();
            ffSearchInput.focus();
        });
    }
});

// ============================================================
//  PRIORITY & BUDGET ADJUSTMENTS & EXCLUSIONS LOGIC
// ============================================================
function getPriority(name) {
    let originalName = name;
    if (groupedProducts[name] && groupedProducts[name][0]) {
        originalName = groupedProducts[name][0].originalName;
    }

    if (itemOverrides[originalName] && itemOverrides[originalName].customPriority) {
        return itemOverrides[originalName].customPriority;
    }
    return 'Média';
}

function setPriority(name, priority) {
    let originalName = name;
    if (groupedProducts[name] && groupedProducts[name][0]) {
        originalName = groupedProducts[name][0].originalName;
    }

    if (!itemOverrides[originalName]) {
        itemOverrides[originalName] = {};
    }
    itemOverrides[originalName].customPriority = priority;
    localStorage.setItem('feiraCertaOverrides', JSON.stringify(itemOverrides));
}

function adjustCartToBudget() {
    const budgetInput = document.getElementById('cartBudgetInput');
    const targetBudget = parseFloat(budgetInput?.value) || 0;
    if (targetBudget <= 0) return;

    const itemsKeys = Object.keys(shoppingCart);
    const weight = { 'Alta': 3, 'Média': 2, 'Baixa': 1 };

    const sortedGlobalItems = [...itemsKeys].sort((a, b) => {
        const prioA = getPriority(a);
        const prioB = getPriority(b);
        if (weight[prioB] !== weight[prioA]) {
            return weight[prioB] - weight[prioA];
        }
        return a.localeCompare(b);
    });

    let accumulated = 0;
    let removedCount = 0;

    sortedGlobalItems.forEach(name => {
        const item = shoppingCart[name];
        const cost = item.price * item.qty;
        if (accumulated + cost > targetBudget) {
            delete shoppingCart[name];
            removedCount++;
        } else {
            accumulated += cost;
        }
    });

    if (removedCount > 0) {
        updateCartUI();
        renderProducts(searchInput.value);
        setStatus(`✂️ Lista ajustada! ${removedCount} item(ns) de menor prioridade removido(s) para caber no orçamento.`);
    } else {
        setStatus("Sua lista já cabe no orçamento definido.");
    }
}

function excludeProduct(name) {
    if (confirm(`Deseja ocultar o produto "${name}" da lista de compras e do histórico?`)) {
        let originalName = name;
        if (groupedProducts[name] && groupedProducts[name][0]) {
            originalName = groupedProducts[name][0].originalName;
        }

        if (!excludedItems.includes(originalName)) {
            excludedItems.push(originalName);
            localStorage.setItem('feiraCertaExcludedItems', JSON.stringify(excludedItems));
        }

        if (shoppingCart[name]) {
            delete shoppingCart[name];
            updateCartUI();
        }

        processData(marketData, true);
        setStatus(`❌ Produto "${name}" ocultado com sucesso.`);
    }
}

function restoreProduct(origName) {
    excludedItems = excludedItems.filter(item => item !== origName);
    localStorage.setItem('feiraCertaExcludedItems', JSON.stringify(excludedItems));
    processData(marketData, true);
    renderExcludedItems();
    setStatus(`✅ Produto restaurado com sucesso.`);
}

function restoreAllProducts() {
    if (excludedItems.length === 0) return;
    if (confirm("Deseja restaurar todos os itens ocultados?")) {
        excludedItems = [];
        localStorage.setItem('feiraCertaExcludedItems', JSON.stringify([]));
        processData(marketData, true);
        renderExcludedItems();
        setStatus("✅ Todos os produtos foram restaurados.");
        document.getElementById('excludedModal').classList.remove('active');
    }
}

function renderExcludedItems() {
    const container = document.getElementById('excludedItemsList');
    if (!container) return;
    container.innerHTML = '';

    if (excludedItems.length === 0) {
        container.innerHTML = '<div style="color: var(--text-secondary); text-align: center; padding: 1.5rem 0; font-size: 0.9rem;">Nenhum item ocultado.</div>';
        return;
    }

    excludedItems.forEach(origName => {
        let displayName = getSimplifiedName(origName) || origName;

        const div = document.createElement('div');
        div.className = 'excluded-item-row';
        div.innerHTML = `
            <span style="font-size: 0.9rem; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 300px;" title="${displayName}">${displayName}</span>
            <button class="btn-restore-item" data-name="${origName}" title="Restaurar Item">
                <i class="ph ph-arrow-counter-clockwise"></i>
            </button>
        `;

        div.querySelector('.btn-restore-item').addEventListener('click', (e) => {
            const nameToRestore = e.currentTarget.getAttribute('data-name');
            restoreProduct(nameToRestore);
        });

        container.appendChild(div);
    });
}

function updateExcludedCount() {
    const countEl = document.getElementById('excludedCount');
    if (countEl) {
        countEl.textContent = excludedItems.length;
    }
}

// ============================================================
//  COMPARATIVO MÊS A MÊS
// ============================================================

function getYearMonthKey(dateObj) {
    if (!dateObj || isNaN(dateObj.getTime())) return null;
    const year = dateObj.getFullYear();
    const month = String(dateObj.getMonth() + 1).padStart(2, '0');
    return `${year}-${month}`;
}

function getAvailableMonths() {
    const months = new Set();
    Object.values(groupedProducts).forEach(history => {
        history.forEach(h => {
            if (h.datetime && !isNaN(h.datetime.getTime())) {
                const key = getYearMonthKey(h.datetime);
                if (key) months.add(key);
            }
        });
    });
    return Array.from(months).sort();
}

const MONTH_NAMES_SHORT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
function formatMonthKey(key) {
    if (!key) return '';
    const [year, month] = key.split('-');
    const mIdx = parseInt(month, 10) - 1;
    return `${MONTH_NAMES_SHORT[mIdx]} / ${year}`;
}

function initCompareMonths() {
    const monthASelect = document.getElementById('compareMonthA');
    const monthBSelect = document.getElementById('compareMonthB');
    if (!monthASelect || !monthBSelect) return;

    const months = getAvailableMonths();

    // Salva o valor atual para tentar restaurar após repopular
    const valA = monthASelect.value;
    const valB = monthBSelect.value;

    monthASelect.innerHTML = '';
    monthBSelect.innerHTML = '';

    if (months.length === 0) {
        monthASelect.innerHTML = '<option value="">Nenhum dado</option>';
        monthBSelect.innerHTML = '<option value="">Nenhum dado</option>';
        return;
    }

    months.forEach(m => {
        const optionText = formatMonthKey(m);
        monthASelect.add(new Option(optionText, m));
        monthBSelect.add(new Option(optionText, m));
    });

    // Tenta restaurar seleções anteriores
    if (months.includes(valA)) {
        monthASelect.value = valA;
    } else if (months.length >= 2) {
        monthASelect.value = months[months.length - 2];
    } else {
        monthASelect.value = months[0];
    }

    if (months.includes(valB)) {
        monthBSelect.value = valB;
    } else if (months.length >= 1) {
        monthBSelect.value = months[months.length - 1];
    } else {
        monthBSelect.value = months[0];
    }
}

function updateCompareView() {
    const monthASelect = document.getElementById('compareMonthA');
    const monthBSelect = document.getElementById('compareMonthB');
    if (!monthASelect || !monthBSelect) return;

    const monthA = monthASelect.value;
    const monthB = monthBSelect.value;

    const grid = document.getElementById('compareCategoriesGrid');
    const tbody = document.getElementById('compareTableBody');
    const execSummary = document.getElementById('compareExecutiveSummary');

    if (!monthA || !monthB) {
        if (execSummary) execSummary.innerHTML = '';
        if (grid) grid.innerHTML = '<div style="grid-column: 1/-1; text-align:center; padding: 2rem; color:var(--text-secondary);">Por favor, selecione dois meses para comparar.</div>';
        if (tbody) tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; color:var(--text-secondary); padding: 2rem;">Nenhum dado para exibir.</td></tr>';
        return;
    }

    if (monthA === monthB) {
        if (execSummary) {
            execSummary.innerHTML = `
                <div style="text-align:center; padding: 2.5rem; color: var(--text-secondary);">
                    <i class="ph ph-scales" style="font-size: 2.2rem; color: #818cf8; margin-bottom: 0.75rem; display: block;"></i>
                    <h4 style="font-size: 1.1rem; color: var(--text-primary); margin-bottom: 0.35rem;">Selecione Meses Distintos</h4>
                    <p style="font-size: 0.85rem; max-width: 480px; margin: 0 auto;">Para gerar o Resumo Executivo e analisar a evolução de preços e desembolso, escolha um <strong>Mês de Referência (Mês A)</strong> e um <strong>Mês de Comparação (Mês B)</strong> diferentes.</p>
                </div>
            `;
        }
        if (grid) grid.innerHTML = '<div style="grid-column: 1/-1; text-align:center; padding: 2rem; color:var(--text-secondary);">Escolha meses diferentes para ver a variação por categoria.</div>';
        if (tbody) tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; color:var(--text-secondary); padding: 2rem;">Escolha meses diferentes para ver a comparação de itens.</td></tr>';
        return;
    }

    // Atualizar títulos das colunas na tabela de itens
    const thMonthA = document.getElementById('thMonthA');
    const thMonthB = document.getElementById('thMonthB');
    if (thMonthA) thMonthA.textContent = formatMonthKey(monthA);
    if (thMonthB) thMonthB.textContent = formatMonthKey(monthB);

    const categoryExpenses = {};
    const itemsComparison = [];

    // Obter todas as categorias conhecidas e inicializá-las
    const cats = new Set();
    Object.keys(groupedProducts).forEach(name => cats.add(resolveCategory(name)));
    cats.forEach(c => {
        categoryExpenses[c] = { totalA: 0, totalB: 0 };
    });

    Object.keys(groupedProducts).forEach(name => {
        const history = groupedProducts[name];
        const category = resolveCategory(name);

        const purchasesA = history.filter(h => h.datetime && getYearMonthKey(h.datetime) === monthA);
        const purchasesB = history.filter(h => h.datetime && getYearMonthKey(h.datetime) === monthB);

        let spentItemA = 0;
        let spentItemB = 0;
        let qtyItemA = 0;
        let qtyItemB = 0;

        // Somar para gastos de categorias
        purchasesA.forEach(h => {
            const cost = (h.price || 0) * (h.qty || 1);
            spentItemA += cost;
            qtyItemA += (h.qty || 1);
            if (categoryExpenses[category]) {
                categoryExpenses[category].totalA += cost;
            }
        });
        purchasesB.forEach(h => {
            const cost = (h.price || 0) * (h.qty || 1);
            spentItemB += cost;
            qtyItemB += (h.qty || 1);
            if (categoryExpenses[category]) {
                categoryExpenses[category].totalB += cost;
            }
        });

        // Calcular preços unitários médios
        let priceA = null;
        let priceB = null;

        if (purchasesA.length > 0) {
            const sumPrices = purchasesA.reduce((sum, h) => sum + h.price, 0);
            priceA = sumPrices / purchasesA.length;
        }

        if (purchasesB.length > 0) {
            const sumPrices = purchasesB.reduce((sum, h) => sum + h.price, 0);
            priceB = sumPrices / purchasesB.length;
        }

        if (priceA !== null || priceB !== null) {
            let changeType = 'Manteve';
            let changePct = 0;

            if (priceA !== null && priceB !== null) {
                changePct = ((priceB - priceA) / priceA) * 100;
                if (changePct > 0.01) {
                    changeType = 'Aumentou';
                } else if (changePct < -0.01) {
                    changeType = 'Baixou';
                } else {
                    changeType = 'Manteve';
                    changePct = 0;
                }
            } else if (priceA !== null && priceB === null) {
                changeType = 'NaoCompradoB';
            } else if (priceA === null && priceB !== null) {
                changeType = 'NaoCompradoA';
            }

            itemsComparison.push({
                name,
                category,
                priceA,
                priceB,
                qtyA: qtyItemA,
                qtyB: qtyItemB,
                spentA: spentItemA,
                spentB: spentItemB,
                diffSpent: spentItemB - spentItemA,
                changeType,
                changePct
            });
        }
    });

    renderCompareExecutiveSummary(monthA, monthB, categoryExpenses, itemsComparison);
    renderCompareCategories(categoryExpenses);
    renderCompareMarketsSummary();
    window.compareItemsData = itemsComparison;
    renderCompareItems();
}

function renderCompareCategories(categoryExpenses) {
    const grid = document.getElementById('compareCategoriesGrid');
    if (!grid) return;

    grid.innerHTML = '';

    const sortedCats = Object.keys(categoryExpenses).sort((a, b) => {
        return categoryExpenses[b].totalB - categoryExpenses[a].totalB;
    });

    const colorMap = {
        hortifruti: '#22c55e', acougue: '#ef4444', limpeza: '#3b82f6',
        higiene: '#d946ef', laticinios: '#eab308', mercearia: '#f97316',
        bebidas: '#0ea5e9', doces: '#ec4899', padaria: '#f59e0b',
        utilidades: '#8b5cf6', outros: '#a1a1aa'
    };

    let totalGeralA = 0;
    let totalGeralB = 0;

    sortedCats.forEach(cat => {
        const { totalA, totalB } = categoryExpenses[cat];
        totalGeralA += totalA;
        totalGeralB += totalB;

        if (totalA === 0 && totalB === 0) return;

        const diff = totalB - totalA;
        const diffPct = totalA > 0 ? (diff / totalA) * 100 : 0;

        const colorKey = getColorClassForCategory(cat);
        const color = colorMap[colorKey] || '#6366f1';

        const card = document.createElement('div');
        card.className = 'compare-cat-card';
        card.style.setProperty('--card-accent', color);

        let diffText = '';
        let diffClass = '';
        if (diff > 0.01) {
            diffText = `+${formatCurrency(diff)} (+${diffPct.toFixed(0)}%)`;
            diffClass = 'trend-up';
        } else if (diff < -0.01) {
            diffText = `${formatCurrency(diff)} (${diffPct.toFixed(0)}%)`;
            diffClass = 'trend-down';
        } else {
            diffText = `Sem variação`;
            diffClass = 'trend-equal';
        }

        card.innerHTML = `
            <div class="cat-name">${cat}</div>
            <div class="cat-values">
                <div class="val-month"><span>Mês A:</span> <strong>${formatCurrency(totalA)}</strong></div>
                <div class="val-month"><span>Mês B:</span> <strong>${formatCurrency(totalB)}</strong></div>
            </div>
            <div class="cat-trend ${diffClass}">
                <i class="ph ${diff > 0.01 ? 'ph-trend-up' : diff < -0.01 ? 'ph-trend-down' : 'ph-equals'}"></i>
                <span>${diffText}</span>
            </div>
        `;

        card.addEventListener('click', () => {
            const catFilter = document.getElementById('compareCategoryFilter');
            if (catFilter) {
                catFilter.value = cat;
                renderCompareItems();

                const tableSection = document.querySelector('.compare-details-section');
                if (tableSection) {
                    tableSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
            }
        });

        grid.appendChild(card);
    });

    if (totalGeralA > 0 || totalGeralB > 0) {
        const diffGeral = totalGeralB - totalGeralA;
        const diffGeralPct = totalGeralA > 0 ? (diffGeral / totalGeralA) * 100 : 0;

        let diffGeralText = '';
        let diffGeralClass = '';
        if (diffGeral > 0.01) {
            diffGeralText = `+${formatCurrency(diffGeral)} (+${diffGeralPct.toFixed(1)}%)`;
            diffGeralClass = 'trend-up';
        } else if (diffGeral < -0.01) {
            diffGeralText = `${formatCurrency(diffGeral)} (${diffGeralPct.toFixed(1)}%)`;
            diffGeralClass = 'trend-down';
        } else {
            diffGeralText = `Sem variação`;
            diffGeralClass = 'trend-equal';
        }

        const totalCard = document.createElement('div');
        totalCard.className = 'compare-cat-card total-card';
        totalCard.style.setProperty('--card-accent', 'linear-gradient(135deg, #60a5fa, #a78bfa)');
        totalCard.innerHTML = `
            <div class="cat-name">TOTAL GERAL</div>
            <div class="cat-values">
                <div class="val-month"><span>Mês A:</span> <strong>${formatCurrency(totalGeralA)}</strong></div>
                <div class="val-month"><span>Mês B:</span> <strong>${formatCurrency(totalGeralB)}</strong></div>
            </div>
            <div class="cat-trend ${diffGeralClass}">
                <i class="ph ${diffGeral > 0.01 ? 'ph-trend-up' : diffGeral < -0.01 ? 'ph-trend-down' : 'ph-equals'}"></i>
                <span>${diffGeralText}</span>
            </div>
        `;

        totalCard.addEventListener('click', () => {
            const catFilter = document.getElementById('compareCategoryFilter');
            if (catFilter) {
                catFilter.value = 'Todas';
                renderCompareItems();
            }
        });

        grid.insertBefore(totalCard, grid.firstChild);
    }

    const catFilter = document.getElementById('compareCategoryFilter');
    if (catFilter) {
        const activeVal = catFilter.value;
        catFilter.innerHTML = '<option value="Todas">Todas as Categorias</option>';
        sortedCats.forEach(cat => {
            const { totalA, totalB } = categoryExpenses[cat];
            if (totalA > 0 || totalB > 0) {
                catFilter.add(new Option(cat, cat));
            }
        });
        if (Array.from(catFilter.options).some(opt => opt.value === activeVal)) {
            catFilter.value = activeVal;
        } else {
            catFilter.value = 'Todas';
        }
    }
}

function renderCompareItems() {
    const tbody = document.getElementById('compareTableBody');
    if (!tbody) return;

    tbody.innerHTML = '';

    const categoryFilter = document.getElementById('compareCategoryFilter')?.value || 'Todas';
    const priceChangeFilter = document.getElementById('comparePriceChangeFilter')?.value || 'Todos';

    let filtered = window.compareItemsData || [];

    if (categoryFilter !== 'Todas') {
        filtered = filtered.filter(item => item.category === categoryFilter);
    }

    if (priceChangeFilter !== 'Todos') {
        filtered = filtered.filter(item => item.changeType === priceChangeFilter);
    }

    filtered.sort((a, b) => a.name.localeCompare(b.name));

    if (filtered.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding: 2rem; color:var(--text-secondary);">Nenhum item corresponde aos filtros selecionados.</td></tr>`;
        return;
    }

    filtered.forEach(item => {
        const tr = document.createElement('tr');

        let varBadge = '';
        if (item.changeType === 'Aumentou') {
            varBadge = `<span class="badge-price-change badge-price-up"><i class="ph ph-arrow-up"></i> +${item.changePct.toFixed(1)}%</span>`;
        } else if (item.changeType === 'Baixou') {
            varBadge = `<span class="badge-price-change badge-price-down"><i class="ph ph-arrow-down"></i> ${item.changePct.toFixed(1)}%</span>`;
        } else if (item.changeType === 'Manteve') {
            varBadge = `<span class="badge-price-change badge-price-equal"><i class="ph ph-equals"></i> 0%</span>`;
        } else if (item.changeType === 'NaoCompradoB') {
            varBadge = `<span class="badge-price-change badge-price-missing" title="Não comprado no Mês B">Não comprado B</span>`;
        } else if (item.changeType === 'NaoCompradoA') {
            varBadge = `<span class="badge-price-change badge-price-new" title="Novo item no Mês B">Novo em B</span>`;
        }

        const latestHist = groupedProducts[item.name] && groupedProducts[item.name][0];
        const normA = (item.priceA !== null && latestHist) ? extractUnitMeasurement(latestHist.originalName, latestHist.unit, item.priceA) : null;
        const normB = (item.priceB !== null && latestHist) ? extractUnitMeasurement(latestHist.originalName, latestHist.unit, item.priceB) : null;
        const priceAText = item.priceA !== null ? formatCurrency(item.priceA) + (normA ? `<div class="compare-norm-sub">${normA.label}</div>` : '') : '<span style="color:var(--text-secondary); opacity:0.4;">-</span>';
        const priceBText = item.priceB !== null ? formatCurrency(item.priceB) + (normB ? `<div class="compare-norm-sub">${normB.label}</div>` : '') : '<span style="color:var(--text-secondary); opacity:0.4;">-</span>';

        const colorClass = getColorClassForCategory(item.category);

        tr.innerHTML = `
            <td style="font-weight: 500;">${item.name}</td>
            <td><span class="category-pill color-${colorClass}">${item.category}</span></td>
            <td class="text-right font-mono">${priceAText}</td>
            <td class="text-right font-mono" style="font-weight:700;">${priceBText}</td>
            <td class="text-center">${varBadge}</td>
            <td class="text-center">
                <button class="btn-outline-sm view-item-history" data-name="${item.name}" title="Ver Histórico Completo">
                    <i class="ph ph-chart-line-up"></i>
                </button>
            </td>
        `;

        tr.querySelector('.view-item-history').addEventListener('click', (e) => {
            const name = e.currentTarget.getAttribute('data-name');
            openModal(name);
        });

        tbody.appendChild(tr);
    });
}

// ============================================================
//  NAVEGAÇÃO — PLANNER VIEW
// ============================================================
document.addEventListener('DOMContentLoaded', () => {
    const navPlannerBtn = document.getElementById('navPlannerBtn');
    if (navPlannerBtn) {
        navPlannerBtn.addEventListener('click', (e) => {
            e.preventDefault();
            showPlannerView();
        });
    }

    const generatePlanBtn = document.getElementById('generatePlanBtn');
    if (generatePlanBtn) generatePlanBtn.addEventListener('click', generateMonthlyPlan);

    const navEstoqueBtn = document.getElementById('navEstoqueBtn');
    if (navEstoqueBtn) navEstoqueBtn.addEventListener('click', (e) => {
        e.preventDefault();
        openEstoqueModal();
    });

    const closeEstoqueModal = document.getElementById('closeEstoqueModal');
    if (closeEstoqueModal) closeEstoqueModal.addEventListener('click', () => {
        document.getElementById('estoqueModal').classList.remove('active');
    });

    // Fechar clicando fora
    const estoqueModal = document.getElementById('estoqueModal');
    if (estoqueModal) estoqueModal.addEventListener('click', (e) => {
        if (e.target === estoqueModal) estoqueModal.classList.remove('active');
    });

    const toggleEstoqueFormBtn = document.getElementById('toggleEstoqueFormBtn');
    if (toggleEstoqueFormBtn) toggleEstoqueFormBtn.addEventListener('click', () => {
        document.getElementById('estoqueForm').classList.toggle('open');
    });

    const saveEstoqueItemBtn = document.getElementById('saveEstoqueItemBtn');
    if (saveEstoqueItemBtn) saveEstoqueItemBtn.addEventListener('click', saveEstoqueItem);

    const alertCard = document.getElementById('estoqueDashAlertCard');
    if (alertCard) alertCard.addEventListener('click', openEstoqueModal);

    const reporEstoqueNotaBtn = document.getElementById('reporEstoqueNotaBtn');
    if (reporEstoqueNotaBtn) {
        reporEstoqueNotaBtn.addEventListener('click', () => {
            replenishEstoqueFromLatestInvoice();
        });
    }

    const addLowStockModalBtn = document.getElementById('addLowStockToCartModalBtn');
    if (addLowStockModalBtn) addLowStockModalBtn.addEventListener('click', addLowStockToCart);

    const dashAddLowStockBtn = document.getElementById('dashAddLowStockBtn');
    if (dashAddLowStockBtn) {
        dashAddLowStockBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            addLowStockToCart();
        });
    }

    const addLowStockCartBtn = document.getElementById('addLowStockCartBtn');
    if (addLowStockCartBtn) addLowStockCartBtn.addEventListener('click', addLowStockToCart);

    const plannerBudgetInput = document.getElementById('plannerBudgetInput');
    if (plannerBudgetInput) {
        plannerBudgetInput.addEventListener('input', (e) => {
            const val = parseFloat(e.target.value) || 0;
            localStorage.setItem('feiraCertaPlannerBudget', val);
            updatePlannerBudgetSummary();
        });
    }

    // Cart View Mode Buttons
    document.querySelectorAll('.cart-view-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            document.querySelectorAll('.cart-view-btn').forEach(b => b.classList.remove('active'));
            const targetBtn = e.currentTarget;
            targetBtn.classList.add('active');
            cartViewMode = targetBtn.getAttribute('data-mode') || 'category';
            updateCartUI();
        });
    });

    // Cart Quick Add Input Autocomplete
    const quickAddInput = document.getElementById('cartQuickAddInput');
    const quickAddDropdown = document.getElementById('cartQuickAddDropdown');

    if (quickAddInput && quickAddDropdown) {
        quickAddInput.addEventListener('input', () => {
            const q = quickAddInput.value.trim().toLowerCase();
            if (!q || !groupedProducts) {
                quickAddDropdown.classList.remove('active');
                quickAddDropdown.innerHTML = '';
                return;
            }

            const matches = Object.keys(groupedProducts).filter(k => k.toLowerCase().includes(q)).slice(0, 6);
            quickAddDropdown.innerHTML = '';
            
            matches.forEach(name => {
                const history = groupedProducts[name];
                const sorted = [...history].sort((a, b) => (b.datetime || 0) - (a.datetime || 0));
                const price = sorted[0]?.price || 10.00;

                const itemDiv = document.createElement('div');
                itemDiv.className = 'cart-quick-item';
                itemDiv.innerHTML = `
                    <span>${name}</span>
                    <strong style="color:#2dd4bf">${formatCurrency(price)}</strong>
                `;
                itemDiv.addEventListener('click', () => {
                    shoppingCart[name] = { price: price, qty: (shoppingCart[name]?.qty || 0) + 1 };
                    quickAddInput.value = '';
                    quickAddDropdown.classList.remove('active');
                    updateCartUI();
                    if (typeof renderProducts === 'function' && document.getElementById('searchInput')) {
                        renderProducts(document.getElementById('searchInput').value);
                    }
                });
                quickAddDropdown.appendChild(itemDiv);
            });

            if (matches.length > 0) {
                quickAddDropdown.classList.add('active');
            } else {
                quickAddDropdown.classList.remove('active');
            }
        });

        quickAddInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                const text = quickAddInput.value.trim();
                if (!text) return;

                let price = 10.00;
                if (groupedProducts && groupedProducts[text]) {
                    const history = groupedProducts[text];
                    const sorted = [...history].sort((a, b) => (b.datetime || 0) - (a.datetime || 0));
                    price = sorted[0]?.price || 10.00;
                }

                shoppingCart[text] = { price: price, qty: (shoppingCart[text]?.qty || 0) + 1 };
                quickAddInput.value = '';
                quickAddDropdown.classList.remove('active');
                updateCartUI();
                if (typeof renderProducts === 'function' && document.getElementById('searchInput')) {
                    renderProducts(document.getElementById('searchInput').value);
                }
            }
        });

        document.addEventListener('click', (e) => {
            if (!quickAddInput.contains(e.target) && !quickAddDropdown.contains(e.target)) {
                quickAddDropdown.classList.remove('active');
            }
        });
    }

    // Inicializar alertas de estoque ao carregar
    updateEstoqueDashAlert();
});

function showPlannerView() {
    ['dashboardView','productsView','compareView','plannerView'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = (id === 'plannerView') ? 'block' : 'none';
    });
    const sbw = document.getElementById('searchBarWrapper');
    if (sbw) sbw.style.display = 'none';
    document.querySelectorAll('.nav-link').forEach(l => l.classList.remove('active'));
    const btn = document.getElementById('navPlannerBtn');
    if (btn) btn.classList.add('active');
    renderReplenishmentPanel();
}

// ============================================================
//  FUNCIONALIDADE 1 — REPOSIÇÃO AUTOMÁTICA SEMANAL
// ============================================================
function renderReplenishmentPanel() {
    const grid = document.getElementById('replenishmentGrid');
    const hint = document.getElementById('replenDateHint');
    if (!grid) return;

    if (!groupedProducts || Object.keys(groupedProducts).length === 0) {
        grid.innerHTML = '<div class="replen-empty"><i class="ph ph-clock-countdown"></i><span>Carregue seu CSV para ver sugestões.</span></div>';
        return;
    }

    const todayMs  = Date.now();
    const cutoffMs = todayMs - (DATA_CUTOFF_MONTHS * 30.44 * 24 * 60 * 60 * 1000);
    const candidates = [];

    Object.keys(groupedProducts).forEach(name => {
        const history = groupedProducts[name];
        const valid = history.filter(h => h.datetime && !isNaN(h.datetime.getTime()));
        if (valid.length < 2) return;

        const recent = valid.filter(h => h.datetime.getTime() >= cutoffMs);
        const forCycle = recent.length >= 2 ? recent : valid;
        const sorted = [...forCycle].sort((a, b) => a.datetime - b.datetime);

        const byDay = {};
        sorted.forEach(h => {
            const k = h.datetime.toISOString().slice(0, 10);
            if (!byDay[k]) byDay[k] = { ms: h.datetime.getTime(), qty: 0 };
            byDay[k].qty += h.qty;
        });
        const days = Object.keys(byDay).sort();
        if (days.length < 2) return;

        let diffMs = 0, units = 0;
        for (let i = 1; i < days.length; i++) {
            diffMs += byDay[days[i]].ms - byDay[days[i - 1]].ms;
            units  += byDay[days[i - 1]].qty;
        }
        if (units <= 0) return;

        const cyclePerUnit = diffMs / units;
        const allSorted = [...valid].sort((a, b) => b.datetime - a.datetime);
        const lastMs = allSorted[0].datetime.getTime();
        const lastDayKey = allSorted[0].datetime.toISOString().slice(0, 10);
        let lastQty = 0;
        valid.forEach(h => { if (h.datetime.toISOString().slice(0, 10) === lastDayKey) lastQty += h.qty; });
        if (lastQty <= 0) lastQty = 1;

        const urgency = (todayMs - lastMs) / (lastQty * cyclePerUnit);
        if (urgency >= 0.7 && urgency <= 3.5) {
            let label, cls;
            if (urgency >= 2.0) { label = '🔴 Atrasado'; cls = 'urgency-atrasado'; }
            else if (urgency >= 1.0) { label = '🟠 Na hora';  cls = 'urgency-nahora'; }
            else { label = '🟡 Em breve'; cls = 'urgency-embreve'; }

            const avgQty = forCycle.reduce((s, h) => s + h.qty, 0) / forCycle.length;
            candidates.push({
                name, urgency, label, cls,
                qty: Math.max(1, Math.round(avgQty)),
                price: allSorted[0].price,
                cycleDays: Math.round(cyclePerUnit / (24 * 60 * 60 * 1000))
            });
        }
    });

    candidates.sort((a, b) => b.urgency - a.urgency);

    const now = new Date();
    if (hint) hint.textContent = `Semana de ${now.toLocaleDateString('pt-BR')} — ${candidates.length} item(ns) a repor`;

    if (candidates.length === 0) {
        grid.innerHTML = '<div class="replen-empty"><i class="ph ph-check-circle"></i><span>Tudo em dia! Nenhum item precisa de reposição agora.</span></div>';
        return;
    }

    grid.innerHTML = '';
    candidates.slice(0, 24).forEach(item => {
        const inCart = !!shoppingCart[item.name];
        const badgeCls = item.cls.replace('urgency-', '');
        const card = document.createElement('div');
        card.className = `replen-card ${item.cls}`;
        card.innerHTML = `
            <div class="replen-card-name" title="${item.name}">${item.name}</div>
            <div class="replen-card-meta">
                <span class="replen-urgency-badge badge-${badgeCls}">${item.label}</span>
                <span class="replen-price">${formatCurrency(item.price)}</span>
            </div>
            <div style="font-size:0.72rem;color:var(--text-secondary)">Ciclo ~${item.cycleDays}d · Qtd sugerida: ${item.qty}</div>
            <button class="replen-add-btn ${inCart ? 'added' : ''}" data-name="${item.name}" data-price="${item.price}" data-qty="${item.qty}">
                <i class="ph ${inCart ? 'ph-check' : 'ph-shopping-cart-simple'}"></i>
                ${inCart ? 'Na lista' : 'Adicionar à Lista'}
            </button>
        `;
        card.querySelector('.replen-add-btn').addEventListener('click', () => {
            if (!shoppingCart[item.name]) {
                shoppingCart[item.name] = { price: item.price, qty: item.qty };
            } else {
                delete shoppingCart[item.name];
            }
            updateCartUI();
            renderReplenishmentPanel();
        });
        grid.appendChild(card);
    });
}

// ============================================================
//  FUNCIONALIDADE 2 — CONTROLE DE ESTOQUE DOMÉSTICO
// ============================================================
let estoqueItems = JSON.parse(localStorage.getItem('feiraCertaEstoque')) || [];

function saveEstoque() {
    localStorage.setItem('feiraCertaEstoque', JSON.stringify(estoqueItems));
}

function openEstoqueModal() {
    // Preencher sugestões com produtos já conhecidos
    const dl = document.getElementById('estoqueProductSuggest');
    if (dl && groupedProducts) {
        dl.innerHTML = '';
        Object.keys(groupedProducts).slice(0, 120).forEach(name => {
            const opt = document.createElement('option');
            opt.value = name;
            dl.appendChild(opt);
        });
    }
    renderEstoqueList();
    document.getElementById('estoqueModal').classList.add('active');
}

function saveEstoqueItem() {
    const name   = (document.getElementById('estoqueItemName').value || '').trim();
    if (!name) { setStatus('⚠️ Informe o nome do produto.', true); return; }
    const qty    = parseFloat(document.getElementById('estoqueItemQty').value)    || 1;
    const unit   = document.getElementById('estoqueItemUnit').value;
    const expiry = document.getElementById('estoqueItemExpiry').value || null;
    const minQty = parseFloat(document.getElementById('estoqueItemMinQty').value) || 1;

    const existing = estoqueItems.findIndex(i => i.name.toLowerCase() === name.toLowerCase());
    if (existing >= 0) {
        estoqueItems[existing] = { ...estoqueItems[existing], qty, unit, expiry, minQty };
    } else {
        estoqueItems.push({ id: Date.now(), name, qty, unit, expiry, minQty });
    }
    saveEstoque();

    document.getElementById('estoqueItemName').value   = '';
    document.getElementById('estoqueItemQty').value    = '1';
    document.getElementById('estoqueItemExpiry').value = '';
    document.getElementById('estoqueItemMinQty').value = '1';
    document.getElementById('estoqueForm').classList.remove('open');

    renderEstoqueList();
    updateEstoqueDashAlert();
    setStatus(`✅ "${name}" salvo no estoque doméstico.`);
}

function getEstoqueStatus(item) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    if (item.expiry) {
        const exp = new Date(item.expiry + 'T00:00:00');
        const diff = Math.round((exp - today) / (24 * 60 * 60 * 1000));
        if (diff < 0)   return { cls: 'estoque-vencido',     badge: 'estoque-badge-vencido', label: `Vencido há ${-diff}d` };
        if (diff === 0) return { cls: 'estoque-vence-breve', badge: 'estoque-badge-vence',   label: 'Vence HOJE' };
        if (diff <= 7)  return { cls: 'estoque-vence-breve', badge: 'estoque-badge-vence',   label: `Vence em ${diff}d` };
    }
    if (item.qty <= item.minQty) return { cls: 'estoque-baixo', badge: 'estoque-badge-baixo', label: 'Estoque baixo' };
    return { cls: '', badge: 'estoque-badge-ok', label: 'OK' };
}

function renderEstoqueList() {
    const container = document.getElementById('estoqueList');
    const alertsEl  = document.getElementById('estoqueAlertsContainer');
    if (!container) return;

    // --- Alertas rápidos ---
    if (alertsEl) {
        alertsEl.innerHTML = '';
        const today = new Date(); today.setHours(0, 0, 0, 0);
        const vencidos  = estoqueItems.filter(i => i.expiry && new Date(i.expiry + 'T00:00:00') < today);
        const venceHoje = estoqueItems.filter(i => { if (!i.expiry) return false; const d = new Date(i.expiry + 'T00:00:00'); return d.getTime() === today.getTime(); });
        const venceSem  = estoqueItems.filter(i => { if (!i.expiry) return false; const diff = Math.round((new Date(i.expiry + 'T00:00:00') - today) / 864e5); return diff > 0 && diff <= 7; });
        const baixos    = estoqueItems.filter(i => i.qty <= i.minQty && !vencidos.includes(i) && !venceHoje.includes(i));

        function mkAlert(cls, icon, text) {
            const d = document.createElement('div');
            d.className = `estoque-alert-row ${cls}`;
            d.innerHTML = `<i class="ph ${icon}"></i><span>${text}</span>`;
            alertsEl.appendChild(d);
        }
        if (alertsEl.children.length === 0 && vencidos.length + venceHoje.length + venceSem.length + baixos.length > 0) {
            const title = document.createElement('div');
            title.className = 'estoque-alert-title';
            title.textContent = '⚠️ Alertas Ativos';
            alertsEl.appendChild(title);
        }
        if (vencidos.length)  mkAlert('alert-vencido',      'ph-warning-circle', `Vencido(s): ${vencidos.map(i => i.name).join(', ')}`);
        if (venceHoje.length) mkAlert('alert-vence-hoje',   'ph-clock',          `Vence hoje: ${venceHoje.map(i => i.name).join(', ')}`);
        if (venceSem.length)  mkAlert('alert-vence-semana', 'ph-calendar',       `Vence essa semana: ${venceSem.map(i => i.name).join(', ')}`);
        if (baixos.length)    mkAlert('alert-baixo',         'ph-tray',           `Estoque baixo: ${baixos.map(i => i.name).join(', ')}`);
    }

    if (estoqueItems.length === 0) {
        container.innerHTML = '<div class="estoque-empty"><i class="ph ph-warehouse"></i><span>Estoque vazio. Adicione itens!</span></div>';
        return;
    }

    const order = { 'estoque-vencido': 0, 'estoque-vence-breve': 1, 'estoque-baixo': 2, '': 3 };
    const sorted = [...estoqueItems].sort((a, b) => {
        const oa = order[getEstoqueStatus(a).cls] ?? 3;
        const ob = order[getEstoqueStatus(b).cls] ?? 3;
        return oa !== ob ? oa - ob : a.name.localeCompare(b.name);
    });

    container.innerHTML = '';
    sorted.forEach(item => {
        const st = getEstoqueStatus(item);
        const catIcon = getCategoryIconHtml(resolveCategory(item.name));
        const row = document.createElement('div');
        row.className = `estoque-item-row ${st.cls}`;
        row.innerHTML = `
            <div class="estoque-item-icon">${catIcon}</div>
            <div class="estoque-item-info">
                <div class="estoque-item-name">${item.name}</div>
                <div class="estoque-item-meta">
                    <span>${item.unit}</span>
                    ${item.expiry ? `<span>Val: ${new Date(item.expiry + 'T00:00:00').toLocaleDateString('pt-BR')}</span>` : ''}
                    <span>Mín: ${item.minQty}</span>
                </div>
            </div>
            <span class="estoque-status-badge ${st.badge}">${st.label}</span>
            <div class="estoque-item-qty">
                <button class="estoque-qty-btn" data-id="${item.id}" data-delta="-1"><i class="ph ph-minus"></i></button>
                <span class="estoque-qty-val">${item.qty}</span>
                <button class="estoque-qty-btn" data-id="${item.id}" data-delta="1"><i class="ph ph-plus"></i></button>
            </div>
            <button class="btn-del-estoque" data-id="${item.id}" title="Remover"><i class="ph ph-trash"></i></button>
        `;
        row.querySelectorAll('.estoque-qty-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const id    = parseInt(btn.getAttribute('data-id'));
                const delta = parseInt(btn.getAttribute('data-delta'));
                changeEstoqueQty(id, delta);
            });
        });
        row.querySelector('.btn-del-estoque').addEventListener('click', () => {
            removeEstoqueItem(parseInt(item.id));
        });
        container.appendChild(row);
    });
}

function getCategoryIconHtml(cat) {
    const c = (cat || '').toLowerCase();
    if (c.includes('hortifruti')) return '<i class="ph ph-leaf" style="color:#22c55e"></i>';
    if (c.includes('açougue'))   return '<i class="ph ph-fork-knife" style="color:#ef4444"></i>';
    if (c.includes('limpeza'))   return '<i class="ph ph-sparkle" style="color:#3b82f6"></i>';
    if (c.includes('laticínio')) return '<i class="ph ph-drop" style="color:#eab308"></i>';
    if (c.includes('bebida'))    return '<i class="ph ph-cup" style="color:#0ea5e9"></i>';
    if (c.includes('padaria'))   return '<i class="ph ph-bread" style="color:#f59e0b"></i>';
    if (c.includes('higiene'))   return '<i class="ph ph-heart" style="color:#d946ef"></i>';
    return '<i class="ph ph-package" style="color:#a1a1aa"></i>';
}

function changeEstoqueQty(id, delta) {
    const idx = estoqueItems.findIndex(i => i.id === id);
    if (idx < 0) return;
    estoqueItems[idx].qty = Math.max(0, parseFloat((estoqueItems[idx].qty + delta).toFixed(1)));
    saveEstoque();
    renderEstoqueList();
    updateEstoqueDashAlert();
}

function removeEstoqueItem(id) {
    estoqueItems = estoqueItems.filter(i => i.id !== id);
    saveEstoque();
    renderEstoqueList();
    updateEstoqueDashAlert();
}

function updateEstoqueDashAlert() {
    const alertCount = estoqueItems.filter(item => getEstoqueStatus(item).cls !== '').length;
    const dashDiv  = document.getElementById('estoqueDashAlert');
    const badge    = document.getElementById('estoqueBadge');
    const countEl  = document.getElementById('estoqueDashAlertCount');
    const descEl   = document.getElementById('estoqueDashAlertDesc');

    if (dashDiv)  dashDiv.style.display  = alertCount > 0 ? 'block' : 'none';
    if (badge)    badge.style.display    = alertCount > 0 ? 'inline' : 'none';
    if (countEl)  countEl.textContent    = alertCount;
    if (descEl)   descEl.textContent     = `${alertCount} produto(s) precisam de atenção no estoque`;
}

function addLowStockToCart() {
    if (!estoqueItems || estoqueItems.length === 0) {
        setStatus("⚠️ Nenhum item no estoque doméstico. Adicione itens no estoque primeiro.", true);
        return;
    }

    const itemsToReplenish = estoqueItems.filter(item => {
        const status = getEstoqueStatus(item);
        return status.cls !== '';
    });

    if (itemsToReplenish.length === 0) {
        setStatus("✅ Todos os itens do estoque estão em dia!");
        return;
    }

    let addedCount = 0;
    itemsToReplenish.forEach(item => {
        let price = 10.00;
        if (groupedProducts && groupedProducts[item.name] && groupedProducts[item.name].length > 0) {
            const sorted = [...groupedProducts[item.name]].sort((a, b) => (b.datetime || 0) - (a.datetime || 0));
            price = sorted[0].price || 10.00;
        } else if (groupedProducts) {
            const matchKey = Object.keys(groupedProducts).find(k => k.toLowerCase() === item.name.toLowerCase());
            if (matchKey && groupedProducts[matchKey].length > 0) {
                const sorted = [...groupedProducts[matchKey]].sort((a, b) => (b.datetime || 0) - (a.datetime || 0));
                price = sorted[0].price || 10.00;
            }
        }

        const neededQty = Math.max(1, Math.ceil((item.minQty || 1) * 2 - item.qty));
        if (!shoppingCart[item.name]) {
            shoppingCart[item.name] = { price: price, qty: neededQty };
            addedCount++;
        } else {
            shoppingCart[item.name].qty += neededQty;
            addedCount++;
        }
    });

    updateCartUI();
    setStatus(`📦 ${addedCount} produto(s) com estoque baixo/vencendo adicionados à lista de compras!`);

    const cartModal = document.getElementById('cartModal');
    if (cartModal) cartModal.classList.add('active');
}

// ============================================================
//  FUNCIONALIDADE 3 — PLANEJAMENTO MENSAL COM DIVISÃO SEMANAL
// ============================================================
let weekChecks     = JSON.parse(localStorage.getItem('feiraCertaWeekChecks')) || {};
let monthlyPlanCache = null;

function updatePlannerBudgetSummary() {
    if (!monthlyPlanCache || !monthlyPlanCache.weeks) return;
    const mbCard = document.getElementById('monthlyBudget30DaysCard');
    if (!mbCard) return;

    mbCard.style.display = 'flex';

    const weeks = monthlyPlanCache.weeks;
    const totalEst = weeks.reduce((sum, w) => sum + w.items.reduce((s, i) => s + i.price * i.avgMonthlyQty, 0), 0);
    const week1Est = weeks[0] ? weeks[0].items.reduce((s, i) => s + i.price * i.avgMonthlyQty, 0) : 0;
    
    let restWeeksSum = 0;
    for (let i = 1; i < weeks.length; i++) {
        restWeeksSum += weeks[i].items.reduce((s, item) => s + item.price * item.avgMonthlyQty, 0);
    }
    const avgRestWeeks = weeks.length > 1 ? restWeeksSum / (weeks.length - 1) : 0;

    const totEl = document.getElementById('plannerTotalEstVal');
    const sem1El = document.getElementById('plannerSem1Val');
    const semFrescosEl = document.getElementById('plannerSemFrescosVal');
    const bInput = document.getElementById('plannerBudgetInput');
    const pBar = document.getElementById('plannerBudgetProgressBar');
    const pDesc = document.getElementById('plannerBudgetProgressDesc');

    if (totEl) totEl.textContent = formatCurrency(totalEst);
    if (sem1El) sem1El.textContent = formatCurrency(week1Est);
    if (semFrescosEl) semFrescosEl.textContent = `${formatCurrency(avgRestWeeks)}/sem`;

    let targetBudget = parseFloat(bInput?.value) || 1200;
    if (bInput && localStorage.getItem('feiraCertaPlannerBudget')) {
        targetBudget = parseFloat(localStorage.getItem('feiraCertaPlannerBudget')) || targetBudget;
        bInput.value = targetBudget;
    }

    if (targetBudget > 0 && pBar && pDesc) {
        const pct = Math.min(200, Math.round((totalEst / targetBudget) * 100));
        pBar.style.width = Math.min(100, pct) + '%';
        if (pct > 100) {
            pBar.style.background = 'linear-gradient(90deg, #f59e0b, #ef4444)';
            pDesc.textContent = `${pct}% da meta (Excede o orçamento em ${formatCurrency(totalEst - targetBudget)})`;
            pDesc.style.color = '#f87171';
        } else {
            pBar.style.background = 'linear-gradient(90deg, #3b82f6, #10b981)';
            pDesc.textContent = `${pct}% da meta mensal (Saldo estimado: ${formatCurrency(targetBudget - totalEst)})`;
            pDesc.style.color = 'var(--text-secondary)';
        }
    }
}

function generateMonthlyPlan() {
    if (!groupedProducts || Object.keys(groupedProducts).length === 0) {
        setStatus('⚠️ Carregue o CSV primeiro.', true); return;
    }

    const now   = new Date();
    const year  = now.getFullYear();
    const month = now.getMonth();
    const label = MONTH_NAMES[month] + ' / ' + year;
    const plannerLabel = document.getElementById('plannerMonthLabel');
    if (plannerLabel) plannerLabel.textContent = `Plano para ${label} (Ciclo 30 Dias)`;

    const todayMs  = now.getTime();
    const cutoffMs = todayMs - (DATA_CUTOFF_MONTHS * 30.44 * 24 * 60 * 60 * 1000);

    const items = [];
    Object.keys(groupedProducts).forEach(name => {
        const history = groupedProducts[name];
        const valid = history.filter(h => h.datetime && !isNaN(h.datetime.getTime()));
        if (valid.length < 1) return;

        const recent  = valid.filter(h => h.datetime.getTime() >= cutoffMs);
        const forCalc = recent.length >= 1 ? recent : valid;

        const qtyByMonth = {};
        forCalc.forEach(h => {
            const mk = `${h.datetime.getFullYear()}-${h.datetime.getMonth()}`;
            if (!qtyByMonth[mk]) qtyByMonth[mk] = 0;
            qtyByMonth[mk] += h.qty;
        });
        const months   = Object.keys(qtyByMonth).length;
        const totalQty = Object.values(qtyByMonth).reduce((s, v) => s + v, 0);
        const avgMonthlyQty = Math.max(1, Math.round(totalQty / months));

        let totalDay = 0;
        forCalc.forEach(h => totalDay += h.datetime.getDate());
        const avgDay = totalDay / forCalc.length;

        const sortedByDate = [...valid].sort((a, b) => b.datetime - a.datetime);
        const category = resolveCategory(name);
        const isPerishable = PERISHABLE_CATEGORIES.includes(category);

        items.push({ name, avgDay, avgMonthlyQty, price: sortedByDate[0].price, months, category, isPerishable });
    });

    // Ordenar por frequência (mais comprado primeiro)
    items.sort((a, b) => b.months - a.months);
    const topItems = items.slice(0, 120);

    // Distribuir em 4 semanas:
    // Estocáveis (não perecíveis) entram na Semana 1 (Grande Feira Mensal)
    // Perecíveis (hortifruti, padaria, laticínios) são distribuídos nas semanas de consumo
    const weeks = [
        { label: 'Semana 1 (Feira Mensal & Frescos)', range: '1–7',   items: [] },
        { label: 'Semana 2 (Reposição Frescos)',     range: '8–14',  items: [] },
        { label: 'Semana 3 (Reposição Frescos)',     range: '15–21', items: [] },
        { label: 'Semana 4 (Reposição Frescos)',     range: '22–31', items: [] },
    ];

    topItems.forEach(item => {
        if (!item.isPerishable) {
            weeks[0].items.push(item);
        } else {
            const d = item.avgDay;
            let wIdx = 0;
            if (d >= 8  && d < 15)  wIdx = 1;
            else if (d >= 15 && d < 22) wIdx = 2;
            else if (d >= 22)        wIdx = 3;
            weeks[wIdx].items.push(item);
        }
    });

    monthlyPlanCache = { weeks, year, month };
    renderWeeksGrid();
    updatePlannerBudgetSummary();
    setStatus(`📅 Plano de 30 dias gerado com sucesso! (${topItems.length} itens organizados)`);
}

function renderWeeksGrid() {
    const grid = document.getElementById('weeksGrid');
    if (!grid || !monthlyPlanCache) return;

    const { weeks, year, month } = monthlyPlanCache;
    grid.innerHTML = '';

    weeks.forEach((week, wIdx) => {
        if (week.items.length === 0) return;

        const wk = `${year}-${month + 1}-W${wIdx + 1}`;
        if (!weekChecks[wk]) weekChecks[wk] = {};

        const totalEst = week.items.reduce((s, i) => s + i.price * i.avgMonthlyQty, 0);
        const doneCount = week.items.filter(i => weekChecks[wk][i.name]).length;

        const card = document.createElement('div');
        card.className = 'week-card';
        card.innerHTML = `
            <div class="week-card-header">
                <div>
                    <div class="week-title">${week.label} <span style="font-size:0.72rem;color:var(--text-secondary);font-weight:400">(${doneCount}/${week.items.length} ✓)</span></div>
                    <div class="week-date-range">Dias ${week.range}</div>
                </div>
                <span class="week-total-badge">~${formatCurrency(totalEst)}</span>
            </div>
            <div class="week-items-list" id="weekList_${wIdx}"></div>
            <div class="week-card-footer">
                <button class="btn-week-add-all" data-widx="${wIdx}">
                    <i class="ph ph-shopping-cart-simple"></i> Adicionar tudo à lista
                </button>
            </div>
        `;

        const listEl = card.querySelector(`#weekList_${wIdx}`);
        week.items.forEach(item => {
            const checked = !!weekChecks[wk][item.name];
            const row = document.createElement('div');
            row.className = 'week-item-row';
            row.innerHTML = `
                <div class="week-item-check ${checked ? 'done' : ''}" data-wk="${wk}" data-name="${item.name}">
                    ${checked ? '<i class="ph ph-check"></i>' : ''}
                </div>
                <span class="week-item-name ${checked ? 'done-text' : ''}" title="${item.name}">${item.name}</span>
                <span class="week-item-price">${formatCurrency(item.price)}</span>
            `;
            row.querySelector('.week-item-check').addEventListener('click', (e) => {
                const wkk = e.currentTarget.getAttribute('data-wk');
                const nm  = e.currentTarget.getAttribute('data-name');
                weekChecks[wkk][nm] = !weekChecks[wkk][nm];
                localStorage.setItem('feiraCertaWeekChecks', JSON.stringify(weekChecks));
                renderWeeksGrid();
            });
            listEl.appendChild(row);
        });

        card.querySelector('.btn-week-add-all').addEventListener('click', () => {
            let added = 0;
            week.items.forEach(item => {
                if (!shoppingCart[item.name]) {
                    shoppingCart[item.name] = { price: item.price, qty: item.avgMonthlyQty };
                    added++;
                }
            });
            updateCartUI();
            setStatus(`🛒 ${added} itens da ${week.label} adicionados à lista!`);
        });

        grid.appendChild(card);
    });
}

function getLatestInvoiceItems(dataList = null) {
    const entries = [];
    if (dataList) {
        dataList.forEach(row => {
            const originalProduct = row['Produto']?.trim();
            if (!originalProduct) return;
            if (excludedItems.includes(originalProduct)) return;

            const dateRaw = row['Data']?.trim();
            const dt = parseDate(dateRaw);
            if (!dt || isNaN(dt.getTime())) return;

            let qtyRaw = row['Quantidade'] ? row['Quantidade'].toString().replace(/\s/g, '').replace(',', '.') : "1";
            let parsedQty = parseFloat(qtyRaw);
            if (isNaN(parsedQty) || parsedQty <= 0) parsedQty = 1;

            const unit = row['Unidade'] || 'UN';

            let product = getSimplifiedName(originalProduct);

            entries.push({
                product,
                date: dateRaw,
                datetime: dt,
                qty: parsedQty,
                unit: unit.toLowerCase()
            });
        });
    } else {
        Object.keys(groupedProducts).forEach(product => {
            groupedProducts[product].forEach(h => {
                if (h.datetime && !isNaN(h.datetime.getTime())) {
                    entries.push({
                        product,
                        date: h.date,
                        datetime: h.datetime,
                        qty: h.qty,
                        unit: (h.unit || 'un').toLowerCase()
                    });
                }
            });
        });
    }

    if (entries.length === 0) return [];

    let latestMs = 0;
    entries.forEach(e => {
        if (e.datetime.getTime() > latestMs) {
            latestMs = e.datetime.getTime();
        }
    });

    if (latestMs === 0) return [];

    const latestDateObj = new Date(latestMs);
    const latestDateStr = latestDateObj.toISOString().slice(0, 10);

    const latestEntries = entries.filter(e => {
        return e.datetime.toISOString().slice(0, 10) === latestDateStr;
    });

    return latestEntries;
}

function replenishEstoqueFromLatestInvoice(dataList = null) {
    const itemsToReplenish = getLatestInvoiceItems(dataList);
    if (itemsToReplenish.length === 0) {
        setStatus("⚠️ Nenhuma compra encontrada para repor.", true);
        return;
    }

    const grouped = {};
    itemsToReplenish.forEach(item => {
        if (!grouped[item.product]) {
            grouped[item.product] = { qty: 0, unit: item.unit };
        }
        grouped[item.product].qty += item.qty;
    });

    let addedCount = 0;
    let updatedCount = 0;

    Object.keys(grouped).forEach(name => {
        const info = grouped[name];
        const existingIdx = estoqueItems.findIndex(i => i.name.toLowerCase() === name.toLowerCase());
        if (existingIdx >= 0) {
            estoqueItems[existingIdx].qty = parseFloat((estoqueItems[existingIdx].qty + info.qty).toFixed(1));
            if (info.unit && info.unit !== 'un') {
                estoqueItems[existingIdx].unit = info.unit;
            }
            updatedCount++;
        } else {
            estoqueItems.push({
                id: Date.now() + Math.random(),
                name: name,
                qty: info.qty,
                unit: info.unit || 'un',
                expiry: null,
                minQty: 1
            });
            addedCount++;
        }
    });

    saveEstoque();
    renderEstoqueList();
    updateEstoqueDashAlert();

    const dateStr = itemsToReplenish[0].date;
    setStatus(`📦 Estoque doméstico reabastecido com a nota de ${dateStr} (${addedCount} novos, ${updatedCount} atualizados).`);
}

// ==========================================
// DICAS DE ECONOMIA & RECOMENDAÇÃO DE MERCADO
// ==========================================
function getMarketPriceComparison(productName) {
    const entries = groupedProducts[productName];
    if (!entries || entries.length === 0) return null;

    const marketPrices = {};
    entries.forEach(e => {
        if (!e.market || !e.price || e.price <= 0) return;
        if (!marketPrices[e.market] || (e.datetime && e.datetime > marketPrices[e.market].datetime)) {
            marketPrices[e.market] = {
                price: e.price,
                date: e.date,
                datetime: e.datetime
            };
        }
    });

    const markets = Object.keys(marketPrices);
    if (markets.length < 2) return null;

    let cheapestMarket = null;
    let minPrice = Infinity;
    let expensiveMarket = null;
    let maxPrice = -Infinity;

    markets.forEach(m => {
        const p = marketPrices[m].price;
        if (p < minPrice) {
            minPrice = p;
            cheapestMarket = m;
        }
        if (p > maxPrice) {
            maxPrice = p;
            expensiveMarket = m;
        }
    });

    if (maxPrice <= minPrice || minPrice === 0) return null;

    const diff = maxPrice - minPrice;
    const diffPercent = Math.round((diff / maxPrice) * 100);

    return {
        cheapestMarket,
        minPrice,
        expensiveMarket,
        maxPrice,
        diff,
        diffPercent,
        allMarkets: marketPrices
    };
}

function renderEconomyTips() {
    const section = document.getElementById('economyTipsSection');
    const grid = document.getElementById('economyTipsGrid');
    if (!section || !grid) return;

    const tips = [];

    Object.keys(groupedProducts).forEach(name => {
        const comp = getMarketPriceComparison(name);
        if (comp && comp.diffPercent >= 8 && comp.diff >= 0.40) {
            tips.push({
                product: name,
                ...comp
            });
        }
    });

    tips.sort((a, b) => b.diff - a.diff);

    if (tips.length === 0) {
        section.style.display = 'none';
        return;
    }

    section.style.display = 'block';
    grid.innerHTML = tips.slice(0, 8).map(tip => `
        <div class="economy-tip-card">
            <div class="tip-header">
                <strong>${tip.product}</strong>
                <span class="tip-savings-badge">Economia de ${tip.diffPercent}%</span>
            </div>
            <div class="tip-body">
                <div class="tip-market cheapest">
                    <i class="ph ph-check-circle" style="color:#34d399"></i>
                    <span><strong>${tip.cheapestMarket}</strong>: ${formatCurrency(tip.minPrice)}</span>
                </div>
                <div class="tip-market expensive">
                    <i class="ph ph-x-circle" style="color:#f87171"></i>
                    <span><strong>${tip.expensiveMarket}</strong>: ${formatCurrency(tip.maxPrice)}</span>
                </div>
            </div>
        </div>
    `).join('');
}

// ==========================================
// IMPORTAÇÃO DIRETA DE NFC-e (CLIENT-SIDE)
// ==========================================
let lastParsedNfcResult = null;

function parseNfcInput(rawText, manualMarket = '', manualDate = '') {
    let market = manualMarket.trim();
    let dateStr = manualDate.trim();
    let items = [];

    if (!rawText || !rawText.trim()) return null;

    if (rawText.includes('<html') || rawText.includes('<tr') || rawText.includes('<div') || rawText.includes('<table')) {
        const parser = new DOMParser();
        const doc = parser.parseFromString(rawText, 'text/html');

        if (!market) {
            const u20 = doc.querySelector('#u20') || doc.querySelector('.txtTopo') || doc.querySelector('#conteudo header');
            if (u20) market = u20.textContent.trim();
        }

        if (!dateStr) {
            const fullText = doc.body.textContent;
            const matchDate = fullText.match(/(\d{2}\/\d{2}\/\d{4})/);
            if (matchDate) dateStr = matchDate[1];
        }

        const rows = doc.querySelectorAll('tr');
        rows.forEach(tr => {
            const nameEl = tr.querySelector('.txtTit') || tr.querySelector('td:nth-child(1)');
            if (!nameEl) return;
            const name = nameEl.textContent.trim();
            if (!name || name.toUpperCase().includes('PRODUTO') || name.toUpperCase().includes('DESCRICAO')) return;

            const qtdEl = tr.querySelector('.Rqtd') || tr.querySelector('td:nth-child(2)');
            const unEl = tr.querySelector('.RUN') || tr.querySelector('td:nth-child(3)');
            const vuEl = tr.querySelector('.RvlUnit') || tr.querySelector('td:nth-child(4)');
            const vtEl = tr.querySelector('.valor') || tr.querySelector('td:nth-child(5)');

            let qty = qtdEl ? qtdEl.textContent.replace(/[^\d,.]/g, '').replace(',', '.') : '1';
            let unit = unEl ? unEl.textContent.replace(/UN:/i, '').trim() : 'UN';
            let vUnit = vuEl ? vuEl.textContent.replace(/[^\d,.]/g, '').replace(',', '.') : '0';
            let vTotal = vtEl ? vtEl.textContent.replace(/[^\d,.]/g, '').replace(',', '.') : '0';

            const parsedQty = parseFloat(qty) || 1;
            const parsedVU = parseFloat(vUnit) || 0;
            let parsedVT = parseFloat(vTotal) || (parsedQty * parsedVU);

            if (name && (parsedVU > 0 || parsedVT > 0)) {
                items.push({
                    product: getSimplifiedName(name),
                    rawName: name,
                    qty: parsedQty,
                    unit: unit || 'UN',
                    price: parsedVU || (parsedVT / parsedQty),
                    total: parsedVT
                });
            }
        });
    }

    if (items.length === 0) {
        const lines = rawText.split('\n').map(l => l.trim()).filter(l => l);

        if (!market) {
            const knownMarkets = ['ASSAI', 'ASSAÍ', 'LEGAL', 'FORT', 'FRUTARIA', 'SUPERMERCADO', 'ATACADAO', 'COMPER'];
            for (let l of lines) {
                const found = knownMarkets.find(k => l.toUpperCase().includes(k));
                if (found) {
                    market = l;
                    break;
                }
            }
        }

        if (!dateStr) {
            for (let l of lines) {
                const matchDate = l.match(/(\d{2}\/\d{2}\/\d{4})/);
                if (matchDate) {
                    dateStr = matchDate[1];
                    break;
                }
            }
        }

        let currentItemName = '';
        lines.forEach(line => {
            const matchQtd = line.match(/(?:Qtde\.?:?|Qtd\.?:?)\s*([\d,.]+)\s*(?:UN:?\s*([A-Za-z]+))?\s*\d*\s*(?:Vl\.?\s*Unit\.?:?)\s*([\d,.]+)(?:\s*(?:Vl\.?\s*Total\.?:?)\s*([\d,.]+))?/i);
            
            if (matchQtd) {
                let name = currentItemName || 'Produto Importado';
                let qty = parseFloat(matchQtd[1].replace(',', '.')) || 1;
                let unit = matchQtd[2] || 'UN';
                let price = parseFloat(matchQtd[3].replace(',', '.')) || 0;
                let total = matchQtd[4] ? parseFloat(matchQtd[4].replace(',', '.')) : (qty * price);

                name = name.replace(/\(Cód.*?\)/i, '').replace(/Vl\..*/i, '').trim();

                if (name && price > 0) {
                    items.push({
                        product: getSimplifiedName(name),
                        rawName: name,
                        qty,
                        unit,
                        price,
                        total
                    });
                }
                currentItemName = '';
            } else if (!line.toUpperCase().includes('EMISSÃO') && !line.toUpperCase().includes('CNPJ') && !line.toUpperCase().includes('TOTAL R$') && line.length > 2) {
                currentItemName = line;
            }
        });
    }

    if (!dateStr) {
        const today = new Date();
        dateStr = `${String(today.getDate()).padStart(2, '0')}/${String(today.getMonth() + 1).padStart(2, '0')}/${today.getFullYear()}`;
    }

    if (market) {
        const upperMkt = market.toUpperCase();
        if (upperMkt.includes('SENDAS') || upperMkt.includes('ASSAI') || upperMkt.includes('ASSAÍ')) market = 'Assaí';
        else if (upperMkt.includes('SANTO ANTONIO') || upperMkt.includes('LEGAL')) market = 'Legal';
        else if (upperMkt.includes('MIYAZATO') || upperMkt.includes('JULIO')) market = 'Frutaria Julio';
        else if (upperMkt.includes('SDB') || upperMkt.includes('FORT')) market = 'Fort';
        else if (upperMkt.includes('ATACADAO') || upperMkt.includes('ATACADÃO')) market = 'Atacadão';
    } else {
        market = 'Mercado Local';
    }

    return {
        market,
        date: dateStr,
        items
    };
}

function openNfcModal() {
    const modal = document.getElementById('importNfcModal');
    if (!modal) return;
    document.getElementById('nfcTextInput').value = '';
    document.getElementById('nfcMarketInput').value = '';
    document.getElementById('nfcDateInput').value = '';
    document.getElementById('nfcPreviewResult').style.display = 'none';
    document.getElementById('btnSaveNfc').style.display = 'none';
    lastParsedNfcResult = null;
    modal.style.display = 'flex';
}

function closeNfcModal() {
    const modal = document.getElementById('importNfcModal');
    if (modal) modal.style.display = 'none';
}

function setupNfcModalEvents() {
    const closeBtn = document.getElementById('closeImportNfcModal');
    if (closeBtn) closeBtn.addEventListener('click', closeNfcModal);

    const openBtns = [document.getElementById('importNfcBtn')];
    openBtns.forEach(btn => {
        if (btn) btn.addEventListener('click', (e) => {
            e.preventDefault();
            openNfcModal();
        });
    });

    const btnPreview = document.getElementById('btnPreviewNfc');
    if (btnPreview) {
        btnPreview.addEventListener('click', () => {
            const rawText = document.getElementById('nfcTextInput').value;
            const manualMarket = document.getElementById('nfcMarketInput').value;
            const manualDateRaw = document.getElementById('nfcDateInput').value;

            let manualDate = '';
            if (manualDateRaw) {
                const parts = manualDateRaw.split('-');
                if (parts.length === 3) manualDate = `${parts[2]}/${parts[1]}/${parts[0]}`;
            }

            const result = parseNfcInput(rawText, manualMarket, manualDate);
            const previewEl = document.getElementById('nfcPreviewResult');
            const saveBtn = document.getElementById('btnSaveNfc');

            if (!result || result.items.length === 0) {
                previewEl.style.display = 'block';
                previewEl.innerHTML = `<div style="color:var(--danger); padding:0.5rem;"><i class="ph ph-warning"></i> Nenhum produto identificado. Verifique se colou o texto ou HTML correto da nota fiscal.</div>`;
                saveBtn.style.display = 'none';
                return;
            }

            lastParsedNfcResult = result;
            previewEl.style.display = 'block';

            let itemsListHtml = result.items.map(item => `
                <div style="display:flex; justify-content:space-between; font-size:0.85rem; padding:0.3rem 0; border-bottom:1px solid rgba(255,255,255,0.05);">
                    <span><strong>${item.product}</strong> <small style="color:var(--text-secondary)">(${item.rawName})</small></span>
                    <span>${item.qty} ${item.unit} &times; ${formatCurrency(item.price)} = <strong>${formatCurrency(item.total)}</strong></span>
                </div>
            `).join('');

            previewEl.innerHTML = `
                <div style="color:#34d399; margin-bottom:0.5rem; font-size:0.9rem;">
                    <strong><i class="ph ph-check-circle"></i> ${result.items.length} itens identificados</strong> &bull; Mercado: <strong>${result.market}</strong> &bull; Data: <strong>${result.date}</strong>
                </div>
                ${itemsListHtml}
            `;
            saveBtn.style.display = 'inline-block';
        });
    }

    const saveBtn = document.getElementById('btnSaveNfc');
    if (saveBtn) {
        saveBtn.addEventListener('click', () => {
            if (!lastParsedNfcResult || lastParsedNfcResult.items.length === 0) return;

            const userPurchases = JSON.parse(localStorage.getItem('feiraCertaUserPurchases')) || [];

            lastParsedNfcResult.items.forEach(item => {
                userPurchases.push({
                    product: item.product,
                    market: lastParsedNfcResult.market,
                    price: item.price,
                    qty: item.qty,
                    unit: item.unit,
                    date: lastParsedNfcResult.date
                });
            });

            localStorage.setItem('feiraCertaUserPurchases', JSON.stringify(userPurchases));

            processData(marketData, true);
            closeNfcModal();
            setStatus(`✅ ${lastParsedNfcResult.items.length} itens importados com sucesso da nota do ${lastParsedNfcResult.market} (${lastParsedNfcResult.date}).`);
        });
    }
}




/* ==========================================================================
   RENDERIZAÇÃO DO RESUMO EXECUTIVO DE COMPARAÇÃO
   ========================================================================== */
function renderCompareExecutiveSummary(monthA, monthB, categoryExpenses, itemsComparison) {
    const container = document.getElementById('compareExecutiveSummary');
    if (!container) return;

    if (!monthA || !monthB) {
        container.innerHTML = '';
        return;
    }

    // 1. Totais consolidados
    let totalSpentA = 0;
    let totalSpentB = 0;
    Object.values(categoryExpenses).forEach(cat => {
        totalSpentA += (cat.totalA || 0);
        totalSpentB += (cat.totalB || 0);
    });

    const diffSpent = totalSpentB - totalSpentA;
    const diffSpentPct = totalSpentA > 0 ? (diffSpent / totalSpentA) * 100 : 0;

    // 2. Classificação dos itens
    const commonItems = itemsComparison.filter(i => i.priceA !== null && i.priceB !== null);
    const itemsUp = commonItems.filter(i => i.changeType === 'Aumentou');
    const itemsDown = commonItems.filter(i => i.changeType === 'Baixou');
    const itemsEqual = commonItems.filter(i => i.changeType === 'Manteve');
    const newItems = itemsComparison.filter(i => i.changeType === 'NaoCompradoA');
    const cutItems = itemsComparison.filter(i => i.changeType === 'NaoCompradoB');

    // Inflação média observada na cesta comum
    const avgPriceChangePct = commonItems.length > 0
        ? commonItems.reduce((acc, i) => acc + (i.changePct || 0), 0) / commonItems.length
        : 0;

    // 3. Maior vilão de gasto (maior aumento no desembolso absoluto)
    const sortedBySpendDiffDesc = [...itemsComparison].sort((a, b) => (b.diffSpent || 0) - (a.diffSpent || 0));
    const topVillain = sortedBySpendDiffDesc.find(i => (i.diffSpent || 0) > 0.05);

    // Maior alta percentual de preço unitário
    const sortedByPricePctDesc = [...commonItems].sort((a, b) => (b.changePct || 0) - (a.changePct || 0));
    const topPriceSpike = sortedByPricePctDesc.find(i => (i.changePct || 0) > 0.05);

    // 4. Maior economia de gasto (maior redução no desembolso absoluto)
    const sortedBySpendDiffAsc = [...itemsComparison].sort((a, b) => (a.diffSpent || 0) - (b.diffSpent || 0));
    const topSaving = sortedBySpendDiffAsc.find(i => (i.diffSpent || 0) < -0.05);

    // Maior queda percentual de preço unitário
    const sortedByPricePctAsc = [...commonItems].sort((a, b) => (a.changePct || 0) - (b.changePct || 0));
    const topPriceDrop = sortedByPricePctAsc.find(i => (i.changePct || 0) < -0.05);

    // 5. Categoria com maior impacto
    const sortedCats = Object.keys(categoryExpenses).sort((a, b) => {
        const diffB = (categoryExpenses[b].totalB || 0) - (categoryExpenses[b].totalA || 0);
        const diffA = (categoryExpenses[a].totalB || 0) - (categoryExpenses[a].totalA || 0);
        return diffB - diffA;
    });
    const topCatIncreaseName = sortedCats[0];
    const topCatIncreaseDiff = categoryExpenses[topCatIncreaseName]
        ? (categoryExpenses[topCatIncreaseName].totalB - categoryExpenses[topCatIncreaseName].totalA)
        : 0;

    const labelA = formatMonthKey(monthA);
    const labelB = formatMonthKey(monthB);

    // Badges de Variação
    let spendBadge = '';
    if (diffSpent > 0.01) {
        spendBadge = `<span class="exec-badge danger"><i class="ph ph-trend-up"></i> +${formatCurrency(diffSpent)} (+${diffSpentPct.toFixed(1)}%)</span>`;
    } else if (diffSpent < -0.01) {
        spendBadge = `<span class="exec-badge success"><i class="ph ph-trend-down"></i> ${formatCurrency(diffSpent)} (${diffSpentPct.toFixed(1)}%)</span>`;
    } else {
        spendBadge = `<span class="exec-badge neutral"><i class="ph ph-equals"></i> Estável (0%)</span>`;
    }

    let inflationBadge = '';
    if (avgPriceChangePct > 0.01) {
        inflationBadge = `<span class="exec-badge danger"><i class="ph ph-arrow-up-right"></i> +${avgPriceChangePct.toFixed(1)}% média</span>`;
    } else if (avgPriceChangePct < -0.01) {
        inflationBadge = `<span class="exec-badge success"><i class="ph ph-arrow-down-right"></i> ${avgPriceChangePct.toFixed(1)}% média</span>`;
    } else {
        inflationBadge = `<span class="exec-badge neutral"><i class="ph ph-equals"></i> 0.0% média</span>`;
    }

    // Texto Executivo Inteligente
    let executiveAnalysisHtml = `
        <p>No comparativo entre <strong>${labelA}</strong> e <strong>${labelB}</strong>, o desembolso total consolidado passou de <strong>${formatCurrency(totalSpentA)}</strong> para <strong>${formatCurrency(totalSpentB)}</strong> (variação líquida de <strong>${diffSpent >= 0 ? '+' : ''}${formatCurrency(diffSpent)}</strong> ou <strong>${diffSpent >= 0 ? '+' : ''}${diffSpentPct.toFixed(1)}%</strong>).</p>
        <p>Entre os <strong>${commonItems.length} produtos recorrentes</strong> comprados em ambos os períodos, <strong>${itemsUp.length} itens tiveram aumento de preço</strong>, <strong>${itemsDown.length} itens ficaram mais baratos</strong> e <strong>${itemsEqual.length} mantiveram o mesmo patamar</strong>. A inflação média apurada sobre a cesta foi de <strong>${avgPriceChangePct >= 0 ? '+' : ''}${avgPriceChangePct.toFixed(1)}%</strong>.</p>
    `;

    if (topCatIncreaseDiff > 0.01) {
        executiveAnalysisHtml += `<p>A categoria com maior pressão de alta foi <strong>${topCatIncreaseName}</strong>, gerando um acréscimo de <strong>+${formatCurrency(topCatIncreaseDiff)}</strong>. `;
        if (topVillain) {
            executiveAnalysisHtml += `O item de maior impacto nominal individual foi <strong>${topVillain.name}</strong> (+${formatCurrency(topVillain.diffSpent)} no desembolso).`;
        }
        executiveAnalysisHtml += `</p>`;
    } else if (topSaving) {
        executiveAnalysisHtml += `<p>O item de maior alívio orçamentário na comparação foi <strong>${topSaving.name}</strong> (${formatCurrency(topSaving.diffSpent)} no desembolso).</p>`;
    }

    if (newItems.length > 0) {
        const spentNew = newItems.reduce((acc, i) => acc + (i.spentB || 0), 0);
        executiveAnalysisHtml += `<p>💡 <em>Novas inclusões:</em> Foram adicionados <strong>${newItems.length} novos itens</strong> em ${labelB}, somando <strong>${formatCurrency(spentNew)}</strong>.</p>`;
    }

    // Recomendação Executiva
    if (diffSpent > 0.01) {
        executiveAnalysisHtml += `<p style="margin-top:0.35rem; color:#f87171;">📌 <strong>Recomendação Executiva:</strong> O aumento global de gastos foi impulsionado principalmente por altas na categoria ${topCatIncreaseName}. Considere pesquisar marcas concorrentes para os itens com maior subida de preço e planejar reposições antecipadas.</p>`;
    } else {
        executiveAnalysisHtml += `<p style="margin-top:0.35rem; color:#34d399;">📌 <strong>Recomendação Executiva:</strong> Excelente resultado! Houve controle efetivo no desembolso com economia de ${formatCurrency(Math.abs(diffSpent))}. Mantenha a estratégia de compras focada nas promoções de reposição.</p>`;
    }

    const topVillainEscaped = topVillain ? topVillain.name.replace(/'/g, "\\'") : '';
    const topSavingEscaped = topSaving ? topSaving.name.replace(/'/g, "\\'") : '';

    container.innerHTML = `
        <div class="exec-header">
            <div class="exec-title-group">
                <div class="exec-title-icon"><i class="ph ph-presentation-chart"></i></div>
                <div class="exec-title-text">
                    <h3>Resumo Executivo da Comparação</h3>
                    <span>Diagnóstico Estratégico Consolidado: ${labelA} &rarr; ${labelB}</span>
                </div>
            </div>
            <div class="exec-actions">
                <button type="button" class="exec-btn" onclick="window.print()">
                    <i class="ph ph-printer"></i> Imprimir / Relatório
                </button>
            </div>
        </div>

        <div class="exec-kpi-grid">
            <!-- KPI 1: Gasto Consolidado -->
            <div class="exec-kpi-card">
                <div class="exec-kpi-label"><i class="ph ph-wallet" style="color:#60a5fa;"></i> Desembolso Total</div>
                <div class="exec-kpi-val">${formatCurrency(totalSpentB)}</div>
                <div class="exec-kpi-sub">${spendBadge}</div>
                <div class="exec-kpi-sub" style="font-size:0.75rem; margin-top:0.25rem;">Ref. (${labelA}): ${formatCurrency(totalSpentA)}</div>
            </div>

            <!-- KPI 2: Inflação da Cesta -->
            <div class="exec-kpi-card">
                <div class="exec-kpi-label"><i class="ph ph-chart-line-up" style="color:#a78bfa;"></i> Inflação da Cesta</div>
                <div class="exec-kpi-val">${avgPriceChangePct >= 0 ? '+' : ''}${avgPriceChangePct.toFixed(1)}%</div>
                <div class="exec-kpi-sub">${inflationBadge}</div>
                <div class="exec-kpi-sub" style="font-size:0.75rem; margin-top:0.25rem;">${commonItems.length} itens recorrentes</div>
            </div>

            <!-- KPI 3: Maior Vilão de Custo -->
            <div class="exec-kpi-card clickable" onclick="filterCompareToItem('${topVillainEscaped}')" title="Clique para localizar na tabela">
                <div class="exec-kpi-label"><i class="ph ph-arrow-fat-up" style="color:#ef4444;"></i> Maior Pressão</div>
                <div class="exec-kpi-val" style="font-size:1.05rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
                    ${topVillain ? topVillain.name : (topPriceSpike ? topPriceSpike.name : 'Nenhum')}
                </div>
                <div class="exec-kpi-sub">
                    ${topVillain ? `<span class="exec-badge danger">+${formatCurrency(topVillain.diffSpent)}</span>` : '<span class="exec-badge neutral">Sem altas</span>'}
                </div>
                <div class="exec-kpi-sub" style="font-size:0.75rem; margin-top:0.25rem;">
                    ${topPriceSpike ? `Preço unit.: +${topPriceSpike.changePct.toFixed(0)}%` : 'Sem variação'}
                </div>
            </div>

            <!-- KPI 4: Maior Economia -->
            <div class="exec-kpi-card clickable" onclick="filterCompareToItem('${topSavingEscaped}')" title="Clique para localizar na tabela">
                <div class="exec-kpi-label"><i class="ph ph-arrow-fat-down" style="color:#10b981;"></i> Maior Economia</div>
                <div class="exec-kpi-val" style="font-size:1.05rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
                    ${topSaving ? topSaving.name : (topPriceDrop ? topPriceDrop.name : 'Nenhum')}
                </div>
                <div class="exec-kpi-sub">
                    ${topSaving ? `<span class="exec-badge success">${formatCurrency(topSaving.diffSpent)}</span>` : '<span class="exec-badge neutral">Sem reduções</span>'}
                </div>
                <div class="exec-kpi-sub" style="font-size:0.75rem; margin-top:0.25rem;">
                    ${topPriceDrop ? `Preço unit.: ${topPriceDrop.changePct.toFixed(0)}%` : 'Sem variação'}
                </div>
            </div>

            <!-- KPI 5: Dinâmica da Cesta -->
            <div class="exec-kpi-card">
                <div class="exec-kpi-label"><i class="ph ph-scales" style="color:#f59e0b;"></i> Movimentação</div>
                <div class="exec-kpi-val">${itemsComparison.length} <span style="font-size:0.8rem; font-weight:normal; color:var(--text-secondary);">itens</span></div>
                <div class="exec-kpi-sub" style="gap:0.5rem;">
                    <span title="Itens que subiram de preço" style="color:#f87171;">▲ ${itemsUp.length}</span>
                    <span title="Itens que baixaram de preço" style="color:#34d399;">▼ ${itemsDown.length}</span>
                    <span title="Itens de preço estável" style="color:#a1a1aa;">▬ ${itemsEqual.length}</span>
                </div>
                <div class="exec-kpi-sub" style="font-size:0.75rem; margin-top:0.25rem;">
                    ${newItems.length} novos | ${cutItems.length} cortados
                </div>
            </div>
        </div>

        <!-- Parecer Executivo Automatizado -->
        <div class="exec-diagnostic-box">
            <div class="exec-diagnostic-header">
                <i class="ph ph-sparkle"></i>
                <span>Parecer Executivo & Insights Estratégicos</span>
            </div>
            <div class="exec-diagnostic-body">
                ${executiveAnalysisHtml}
            </div>
            <div class="exec-pills-container">
                <span class="exec-pills-label">Filtrar na tabela:</span>
                <button type="button" class="exec-pill-btn pill-danger" onclick="applyCompareFilter('Aumentou')">
                    <i class="ph ph-trend-up"></i> Subiram de Preço (${itemsUp.length})
                </button>
                <button type="button" class="exec-pill-btn pill-success" onclick="applyCompareFilter('Baixou')">
                    <i class="ph ph-trend-down"></i> Baixaram de Preço (${itemsDown.length})
                </button>
                <button type="button" class="exec-pill-btn" onclick="applyCompareFilter('NaoCompradoA')">
                    <i class="ph ph-plus-circle"></i> Novos Itens (${newItems.length})
                </button>
                ${topCatIncreaseName ? `
                <button type="button" class="exec-pill-btn" onclick="applyCompareCategory('${topCatIncreaseName}')">
                    <i class="ph ph-tag"></i> Categoria: ${topCatIncreaseName}
                </button>` : ''}
                <button type="button" class="exec-pill-btn pill-reset" onclick="resetCompareFilters()">
                    <i class="ph ph-arrow-counter-clockwise"></i> Ver Todos
                </button>
            </div>
        </div>
    `;
}

window.applyCompareFilter = function(filterVal) {
    const priceFilter = document.getElementById('comparePriceChangeFilter');
    if (priceFilter) {
        priceFilter.value = filterVal;
        renderCompareItems();
        const tableSec = document.querySelector('.compare-details-section');
        if (tableSec) tableSec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
};

window.applyCompareCategory = function(catVal) {
    const catFilter = document.getElementById('compareCategoryFilter');
    if (catFilter) {
        catFilter.value = catVal;
        renderCompareItems();
        const tableSec = document.querySelector('.compare-details-section');
        if (tableSec) tableSec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
};

window.resetCompareFilters = function() {
    const catFilter = document.getElementById('compareCategoryFilter');
    const priceFilter = document.getElementById('comparePriceChangeFilter');
    if (catFilter) catFilter.value = 'Todas';
    if (priceFilter) priceFilter.value = 'Todos';
    renderCompareItems();
    const tableSec = document.querySelector('.compare-details-section');
    if (tableSec) tableSec.scrollIntoView({ behavior: 'smooth', block: 'start' });
};

window.filterCompareToItem = function(itemName) {
    if (!itemName) return;
    const catFilter = document.getElementById('compareCategoryFilter');
    const priceFilter = document.getElementById('comparePriceChangeFilter');
    if (catFilter) catFilter.value = 'Todas';
    if (priceFilter) priceFilter.value = 'Todos';
    renderCompareItems();

    const tableSec = document.querySelector('.compare-details-section');
    if (tableSec) {
        tableSec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    setTimeout(() => {
        const rows = document.querySelectorAll('#compareTableBody tr');
        rows.forEach(r => {
            const firstCell = r.querySelector('td');
            if (firstCell && firstCell.textContent.toLowerCase().includes(itemName.toLowerCase())) {
                r.scrollIntoView({ behavior: 'smooth', block: 'center' });
                r.style.transition = 'all 0.3s ease';
                r.style.outline = '2px solid #818cf8';
                r.style.backgroundColor = 'rgba(129, 140, 248, 0.2)';
                setTimeout(() => {
                    r.style.outline = '';
                    r.style.backgroundColor = '';
                }, 3500);
            }
        });
    }, 150);
};



// ==========================================================================
//  AGRUPAMENTO INTELIGENTE DE SINÔNIMOS, NORMALIZAÇÃO, MERCADOS E ALERTAS
// ==========================================================================

function resolveAlias(name) {
    if (!name) return '';
    let current = name;
    const visited = new Set();
    while (productAliases[current] && !visited.has(current)) {
        visited.add(current);
        current = productAliases[current];
    }
    return current;
}

function saveAliasesToStorage() {
    localStorage.setItem('feiraCertaAliases', JSON.stringify(productAliases));
}

function extractUnitMeasurement(originalName, unit, price) {
    if (!price || isNaN(price) || price <= 0) return null;
    const u = (unit || '').toLowerCase().trim();
    if (u === 'kg') {
        return { normalizedPrice: price, baseUnit: 'kg', label: `${formatCurrency(price)}/kg` };
    }
    if (u === 'l' || u === 'lt' || u === 'litro') {
        return { normalizedPrice: price, baseUnit: 'L', label: `${formatCurrency(price)}/L` };
    }
    const text = (originalName || '').toUpperCase();
    // Ex: 1,02KG, 672G, 500ML, 1.5L, 2L, 700 G
    const match = text.match(/(\d+(?:[.,]\d+)?)\s*(KG|GR|G|ML|LT|L)\b/);
    if (!match) return null;
    const rawVal = parseFloat(match[1].replace(',', '.'));
    if (isNaN(rawVal) || rawVal <= 0) return null;
    const unitToken = match[2];

    let factor = 0;
    let baseUnit = '';
    if (unitToken === 'KG') {
        factor = rawVal;
        baseUnit = 'kg';
    } else if (unitToken === 'G' || unitToken === 'GR') {
        factor = rawVal / 1000;
        baseUnit = 'kg';
    } else if (unitToken === 'L' || unitToken === 'LT') {
        factor = rawVal;
        baseUnit = 'L';
    } else if (unitToken === 'ML') {
        factor = rawVal / 1000;
        baseUnit = 'L';
    }

    if (factor <= 0 || factor === 1 && (u === 'kg' || u === 'l')) return null;
    const norm = price / factor;
    if (!isFinite(norm) || norm <= 0) return null;
    return {
        normalizedPrice: norm,
        baseUnit,
        label: `≈ ${formatCurrency(norm)}/${baseUnit}`
    };
}

function getTargetPrice(name) {
    const history = groupedProducts[name];
    if (history) {
        for (const h of history) {
            if (h.originalName && itemOverrides[h.originalName] && itemOverrides[h.originalName].targetPrice > 0) {
                return parseFloat(itemOverrides[h.originalName].targetPrice);
            }
        }
    }
    if (itemOverrides[name] && itemOverrides[name].targetPrice > 0) {
        return parseFloat(itemOverrides[name].targetPrice);
    }
    return 0;
}

function getPriceAlertBadge(name, currentPrice) {
    if (!currentPrice || currentPrice <= 0) return '';
    const targetPrice = getTargetPrice(name);
    if (targetPrice > 0) {
        if (currentPrice <= targetPrice) {
            return `<span class="price-alert-badge good" title="Abaixo ou igual ao seu preço alvo"><i class="ph ph-target"></i> No alvo (≤ ${formatCurrency(targetPrice)})</span>`;
        }
        return `<span class="price-alert-badge warn" title="Acima do seu preço alvo de ${formatCurrency(targetPrice)}"><i class="ph ph-warning"></i> Acima do alvo (${formatCurrency(targetPrice)})</span>`;
    }

    const history = groupedProducts[name];
    if (!history || history.length < 2) return '';
    const validPrices = history.map(h => h.price).filter(p => p > 0);
    if (validPrices.length < 2) return '';
    const avg = validPrices.reduce((a, b) => a + b, 0) / validPrices.length;
    if (avg <= 0) return '';

    const diffPct = ((currentPrice - avg) / avg) * 100;
    if (diffPct >= 8) {
        return `<span class="price-alert-badge danger" title="Média histórica: ${formatCurrency(avg)}"><i class="ph ph-siren"></i> +${diffPct.toFixed(0)}% vs média (${formatCurrency(avg)})</span>`;
    }
    if (diffPct <= -8) {
        return `<span class="price-alert-badge good" title="Média histórica: ${formatCurrency(avg)}"><i class="ph ph-fire"></i> ${diffPct.toFixed(0)}% vs média</span>`;
    }
    return '';
}

function renderCompareMarketsSummary() {
    const container = document.getElementById('compareMarketsSummary');
    if (!container) return;

    const marketStats = {};
    const productMarketData = {};

    Object.keys(groupedProducts).forEach(prodName => {
        const hist = groupedProducts[prodName];
        hist.forEach(h => {
            const m = (h.market || '').trim();
            if (!m) return;
            if (!marketStats[m]) {
                marketStats[m] = { name: m, totalSpent: 0, purchases: 0, dates: new Set(), wins: 0, comparable: 0 };
            }
            marketStats[m].totalSpent += (h.price || 0) * (h.qty || 1);
            marketStats[m].purchases += 1;
            if (h.date) marketStats[m].dates.add(h.date);

            if (h.price > 0) {
                if (!productMarketData[prodName]) productMarketData[prodName] = {};
                if (!productMarketData[prodName][m] || (h.datetime && h.datetime > productMarketData[prodName][m].datetime)) {
                    productMarketData[prodName][m] = { price: h.price, datetime: h.datetime, date: h.date };
                }
            }
        });
    });

    const multiMarketItems = [];
    Object.keys(productMarketData).forEach(prodName => {
        const mMap = productMarketData[prodName];
        const mNames = Object.keys(mMap);
        if (mNames.length < 2) return;

        let minPrice = Infinity;
        let maxPrice = -Infinity;
        let cheapest = null;
        let expensive = null;
        mNames.forEach(m => {
            const p = mMap[m].price;
            if (p < minPrice) { minPrice = p; cheapest = m; }
            if (p > maxPrice) { maxPrice = p; expensive = m; }
        });

        mNames.forEach(m => {
            marketStats[m].comparable += 1;
            if (m === cheapest && minPrice < maxPrice) {
                marketStats[m].wins += 1;
            }
        });

        if (maxPrice > minPrice) {
            const diffPct = ((maxPrice - minPrice) / maxPrice) * 100;
            multiMarketItems.push({ prodName, cheapest, minPrice, expensive, maxPrice, diffPct, diffVal: maxPrice - minPrice });
        }
    });

    const marketsList = Object.values(marketStats).sort((a, b) => b.totalSpent - a.totalSpent);
    if (marketsList.length === 0) {
        container.innerHTML = '';
        return;
    }

    multiMarketItems.sort((a, b) => b.diffPct - a.diffPct);
    const topDiffs = multiMarketItems.slice(0, 5);

    const cardsHtml = marketsList.map(m => {
        const winRate = m.comparable > 0 ? Math.round((m.wins / m.comparable) * 100) : 0;
        return `
            <div class="market-rank-card">
                <div class="market-rank-top">
                    <div class="market-rank-name"><i class="ph ph-storefront"></i> ${m.name}</div>
                    ${m.comparable > 0 ? `<span class="market-win-badge ${winRate >= 50 ? 'best' : ''}" title="Percentual de itens comparáveis em que este mercado teve o menor preço">${winRate}% mais barato</span>` : ''}
                </div>
                <div class="market-rank-stats">
                    <div><span>Total gasto:</span> <strong>${formatCurrency(m.totalSpent)}</strong></div>
                    <div><span>Compras / Idas:</span> <strong>${m.purchases} itens (${m.dates.size} notas)</strong></div>
                    ${m.comparable > 0 ? `<div><span>Melhor preço em:</span> <strong>${m.wins} de ${m.comparable} itens</strong></div>` : ''}
                </div>
            </div>
        `;
    }).join('');

    const diffsHtml = topDiffs.length > 0 ? `
        <div class="market-top-diffs">
            <h4><i class="ph ph-piggy-bank"></i> Onde Comprar Mais Barato (Maiores Diferenças)</h4>
            <div class="market-diffs-list">
                ${topDiffs.map(d => `
                    <div class="market-diff-row" onclick="openModal('${d.prodName.replace(/'/g, "\\'")}')">
                        <span class="diff-prod">${d.prodName}</span>
                        <span class="diff-best"><i class="ph ph-check-circle"></i> ${d.cheapest}: <strong>${formatCurrency(d.minPrice)}</strong></span>
                        <span class="diff-worst">vs ${d.expensive}: ${formatCurrency(d.maxPrice)}</span>
                        <span class="exec-badge success">-${d.diffPct.toFixed(0)}%</span>
                    </div>
                `).join('')}
            </div>
        </div>
    ` : '';

    container.innerHTML = `
        <h3 class="compare-subtitle"><i class="ph ph-storefront"></i> Comparativo por Mercado (Onde Comprar Mais Barato)</h3>
        <p style="font-size: 0.8rem; color: var(--text-secondary); margin-bottom: 1rem; margin-top: -0.5rem;">
            Ranking de competitividade entre fornecedores com base no último preço registrado de cada item em comum.
        </p>
        <div class="market-rank-grid">${cardsHtml}</div>
        ${diffsHtml}
    `;
}

// ==========================================================================
//  AGRUPAMENTO INTELIGENTE DE SINÔNIMOS
// ==========================================================================
function normalizeForSimilarity(str) {
    return (str || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\b\d+(?:[.,]\d+)?\s*(kg|gr|g|ml|lt|l|un|pc|pct|cx|fd)\b/g, ' ')
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter(t => t.length >= 3 && !['com', 'sem', 'para', 'tipo', 'trad', 'orig', 'zero'].includes(t));
}

function findSimilarProductPairs() {
    const names = Object.keys(groupedProducts).sort();
    const tokenMap = {};
    names.forEach(n => {
        tokenMap[n] = new Set(normalizeForSimilarity(n));
    });

    const pairs = [];
    for (let i = 0; i < names.length; i++) {
        const a = names[i];
        const setA = tokenMap[a];
        if (setA.size === 0) continue;

        for (let j = i + 1; j < names.length; j++) {
            const b = names[j];
            const setB = tokenMap[b];
            if (setB.size === 0) continue;

            let intersection = 0;
            setA.forEach(t => { if (setB.has(t)) intersection++; });
            if (intersection === 0) continue;

            const union = new Set([...setA, ...setB]).size;
            const jaccard = intersection / union;
            const prefixMatch = (a.slice(0, 6).toLowerCase() === b.slice(0, 6).toLowerCase()) ? 0.15 : 0;
            const score = Math.min(1, jaccard + prefixMatch);

            if (score >= 0.55) {
                const countA = groupedProducts[a]?.length || 0;
                const countB = groupedProducts[b]?.length || 0;
                const target = countA >= countB ? a : b;
                const source = target === a ? b : a;
                pairs.push({ source, target, score });
            }
        }
    }

    pairs.sort((x, y) => y.score - x.score);
    return pairs.slice(0, 25);
}

function updateSynonymsBadge() {
    const badge = document.getElementById('synonymsBadge');
    if (!badge) return;
    const suggestions = findSimilarProductPairs();
    if (suggestions.length > 0) {
        badge.textContent = suggestions.length;
        badge.style.display = 'inline-flex';
    } else {
        badge.style.display = 'none';
    }
}

function mergeProductSynonym(source, target) {
    if (!source || !target || source === target) return;
    const resolvedTarget = resolveAlias(target);
    if (source === resolvedTarget) return;

    Object.keys(productAliases).forEach(k => {
        if (productAliases[k] === source) {
            productAliases[k] = resolvedTarget;
        }
    });
    productAliases[source] = resolvedTarget;
    saveAliasesToStorage();

    if (shoppingCart[source]) {
        if (!shoppingCart[resolvedTarget]) {
            shoppingCart[resolvedTarget] = { ...shoppingCart[source] };
        } else {
            shoppingCart[resolvedTarget].qty += shoppingCart[source].qty;
        }
        delete shoppingCart[source];
        saveCartToStorage();
    }

    processData(marketData, true);
    updateCartUI();
    renderSynonymsModalContent();
    setStatus(`🔗 "${source}" unificado em "${resolvedTarget}"!`);
}

function removeProductSynonym(source) {
    if (!productAliases[source]) return;
    delete productAliases[source];
    saveAliasesToStorage();
    processData(marketData, true);
    updateCartUI();
    renderSynonymsModalContent();
    setStatus(`Vínculo de "${source}" removido.`);
}

function openSynonymsModal() {
    const modal = document.getElementById('synonymsModal');
    if (!modal) return;
    renderSynonymsModalContent();
    modal.classList.add('active');
}

function renderSynonymsModalContent() {
    const suggList = document.getElementById('synonymsSuggestionsList');
    const activeList = document.getElementById('activeSynonymsList');
    const activeCount = document.getElementById('activeSynonymsCount');
    const srcSelect = document.getElementById('synonymSourceSelect');
    const tgtSelect = document.getElementById('synonymTargetSelect');

    const names = Object.keys(groupedProducts).sort((a, b) => a.localeCompare(b));
    if (srcSelect && tgtSelect) {
        const opts = names.map(n => `<option value="${n.replace(/"/g, '&quot;')}">${n}</option>`).join('');
        srcSelect.innerHTML = opts;
        tgtSelect.innerHTML = opts;
        if (names.length > 1) tgtSelect.selectedIndex = 1;
    }

    if (suggList) {
        const pairs = findSimilarProductPairs();
        if (pairs.length === 0) {
            suggList.innerHTML = '<div class="synonyms-empty">Nenhuma duplicidade provável encontrada automaticamente.</div>';
        } else {
            suggList.innerHTML = pairs.map(p => `
                <div class="synonyms-row">
                    <div class="synonyms-pair">
                        <span class="syn-src">${p.source}</span>
                        <i class="ph ph-arrow-right"></i>
                        <span class="syn-tgt">${p.target}</span>
                        <span class="syn-score">${Math.round(p.score * 100)}%</span>
                    </div>
                    <button type="button" class="btn-syn-merge" data-src="${p.source.replace(/"/g, '&quot;')}" data-tgt="${p.target.replace(/"/g, '&quot;')}">
                        <i class="ph ph-git-merge"></i> Mesclar
                    </button>
                </div>
            `).join('');

            suggList.querySelectorAll('.btn-syn-merge').forEach(btn => {
                btn.addEventListener('click', () => {
                    mergeProductSynonym(btn.getAttribute('data-src'), btn.getAttribute('data-tgt'));
                });
            });
        }
    }

    const aliasKeys = Object.keys(productAliases);
    if (activeCount) activeCount.textContent = aliasKeys.length;
    if (activeList) {
        if (aliasKeys.length === 0) {
            activeList.innerHTML = '<div class="synonyms-empty">Nenhum sinônimo configurado ainda.</div>';
        } else {
            activeList.innerHTML = aliasKeys.map(src => `
                <div class="synonyms-row">
                    <div class="synonyms-pair">
                        <span class="syn-src">${src}</span>
                        <i class="ph ph-arrow-right"></i>
                        <span class="syn-tgt">${productAliases[src]}</span>
                    </div>
                    <button type="button" class="btn-syn-remove" data-src="${src.replace(/"/g, '&quot;')}" title="Desfazer agrupamento">
                        <i class="ph ph-trash"></i>
                    </button>
                </div>
            `).join('');

            activeList.querySelectorAll('.btn-syn-remove').forEach(btn => {
                btn.addEventListener('click', () => {
                    removeProductSynonym(btn.getAttribute('data-src'));
                });
            });
        }
    }
}
