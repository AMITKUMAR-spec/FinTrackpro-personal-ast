/* ===========================================================
     Storage keys
  =========================================================== */
  const KEY_USERS = 'fintrack_users';       // { username: { passwordHash, displayName, currency } }
  const KEY_SESSION = 'fintrack_session';   // currently logged-in username, or absent
  const KEY_DARK = 'fintrack_darkmode';      // device-wide preference

  const CURRENCY_SYMBOLS = { USD:'$', EUR:'€', GBP:'£', INR:'₹', JPY:'¥' };
  const ZERO_DECIMAL_CURRENCIES = ['JPY'];

  let currentFilter = 'all';
  let currentTxType = 'expense';
  let chartInstance = null;

  /* ===========================================================
     Accounts: storage helpers
  =========================================================== */
  function loadUsers(){
    try{
      const raw = localStorage.getItem(KEY_USERS);
      return raw ? JSON.parse(raw) : {};
    }catch(e){ return {}; }
  }
  function saveUsers(users){
    localStorage.setItem(KEY_USERS, JSON.stringify(users));
  }
  function getCurrentUsername(){
    return localStorage.getItem(KEY_SESSION);
  }
  // Namespaces a storage key to the signed-in account, so each account
  // gets its own transactions. Note: this is a client-only demo —
  // passwords are hashed before storage, but there is no real server-side
  // security here, so don't reuse a sensitive password.
  function userKey(base){
    const username = getCurrentUsername();
    return `fintrack_${username || 'guest'}_${base}`;
  }
  async function hashPassword(password, salt){
    const enc = new TextEncoder().encode(salt + '::' + password);
    const buf = await crypto.subtle.digest('SHA-256', enc);
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  }

  /* ===========================================================
     Storage helpers
  =========================================================== */
  function loadTransactions(){
    try{
      const raw = localStorage.getItem(userKey('transactions'));
      return raw ? JSON.parse(raw) : [];
    }catch(e){ return []; }
  }
  function saveTransactions(list){
    localStorage.setItem(userKey('transactions'), JSON.stringify(list));
  }
  function loadProfile(){
    const username = getCurrentUsername();
    const users = loadUsers();
    const user = username ? users[username] : null;
    if(!user) return { name:'', currency:'USD' };
    return { name: user.displayName || username, currency: user.currency || 'USD' };
  }
  function saveProfileData(profile){
    const username = getCurrentUsername();
    if(!username) return;
    const users = loadUsers();
    if(!users[username]) return;
    users[username].displayName = profile.name;
    users[username].currency = profile.currency;
    saveUsers(users);
  }

  /* ===========================================================
     Currency formatting
  =========================================================== */
  function formatCurrency(amount){
    const profile = loadProfile();
    const code = profile.currency || 'USD';
    const symbol = CURRENCY_SYMBOLS[code] || '$';
    const decimals = ZERO_DECIMAL_CURRENCIES.includes(code) ? 0 : 2;
    const num = Number(amount) || 0;
    const formatted = Math.abs(num).toLocaleString(undefined, {
      minimumFractionDigits: decimals, maximumFractionDigits: decimals
    });
    return (num < 0 ? '-' : '') + symbol + formatted;
  }

  /* ===========================================================
     Calculations
  =========================================================== */
  function calculateTotals(list){
    let income = 0, expense = 0;
    list.forEach(tx => {
      if(tx.type === 'income') income += Number(tx.amount);
      else expense += Number(tx.amount);
    });
    return { income, expense, balance: income - expense, count: list.length };
  }

  /* ===========================================================
     Rendering: cards
  =========================================================== */
  function renderCards(){
    const list = loadTransactions();
    const totals = calculateTotals(list);
    document.getElementById('cardBalance').textContent = formatCurrency(totals.balance);
    document.getElementById('cardIncome').textContent = formatCurrency(totals.income);
    document.getElementById('cardExpense').textContent = formatCurrency(totals.expense);
    document.getElementById('cardCount').textContent = totals.count;
  }

  /* ===========================================================
     Rendering: table
  =========================================================== */
  function getFilteredTransactions(){
    const list = loadTransactions().slice().sort((a,b) => new Date(b.date) - new Date(a.date));
    if(currentFilter === 'income') return list.filter(t => t.type === 'income');
    if(currentFilter === 'expense') return list.filter(t => t.type === 'expense');
    return list;
  }

  function renderTable(){
    const tbody = document.getElementById('transactionTableBody');
    const emptyState = document.getElementById('emptyState');
    const emptyStateText = document.getElementById('emptyStateText');
    const allTx = loadTransactions();
    const filtered = getFilteredTransactions();

    tbody.innerHTML = '';

    if(filtered.length === 0){
      emptyState.style.display = 'block';
      emptyStateText.textContent = allTx.length === 0
        ? 'No transactions yet.'
        : 'No transactions match this filter.';
      return;
    }
    emptyState.style.display = 'none';

    filtered.forEach(tx => {
      const tr = document.createElement('tr');
      const amountClass = tx.type === 'income' ? 'amount-income' : 'amount-expense';
      const sign = tx.type === 'income' ? '+' : '-';
      tr.innerHTML = `
        <td>${formatDate(tx.date)}</td>
        <td>${escapeHtml(tx.description)}</td>
        <td><span class="category-pill">${escapeHtml(tx.category)}</span></td>
        <td class="text-right ${amountClass}">${sign}${formatCurrency(tx.amount)}</td>
        <td class="text-right"><button class="delete-btn" onclick="deleteTransaction(${tx.id})">Delete</button></td>
      `;
      tbody.appendChild(tr);
    });
  }

  function formatDate(dateStr){
    if(!dateStr) return '—';
    const d = new Date(dateStr + 'T00:00:00');
    if(isNaN(d)) return dateStr;
    return d.toLocaleDateString(undefined, { year:'numeric', month:'short', day:'numeric' });
  }

  function escapeHtml(str){
    const div = document.createElement('div');
    div.textContent = str == null ? '' : String(str);
    return div.innerHTML;
  }

  /* ===========================================================
     Rendering: chart
  =========================================================== */
  function renderChart(){
    const list = loadTransactions().slice().sort((a,b) => new Date(a.date) - new Date(b.date));
    const canvas = document.getElementById('cashFlowChart');
    const emptyMsg = document.getElementById('chartEmpty');

    if(chartInstance){
      chartInstance.destroy();
      chartInstance = null;
    }

    if(list.length === 0){
      emptyMsg.style.display = 'flex';
      canvas.style.display = 'none';
      return;
    }
    emptyMsg.style.display = 'none';
    canvas.style.display = 'block';

    // Group totals by date
    const byDate = {};
    list.forEach(tx => {
      if(!byDate[tx.date]) byDate[tx.date] = { income:0, expense:0 };
      byDate[tx.date][tx.type] += Number(tx.amount);
    });
    const dates = Object.keys(byDate).sort((a,b) => new Date(a) - new Date(b));
    const labels = dates.map(formatDate);
    const incomeData = dates.map(d => byDate[d].income);
    const expenseData = dates.map(d => byDate[d].expense);

    const isDark = document.body.classList.contains('dark');
    const gridColor = isDark ? 'rgba(255,255,255,0.07)' : 'rgba(20,20,60,0.06)';
    const tickColor = isDark ? '#9499BC' : '#6B7080';

    chartInstance = new Chart(canvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels: labels,
        datasets: [
          { label: 'Income', data: incomeData, backgroundColor: '#15803D', borderRadius: 4, maxBarThickness: 36 },
          { label: 'Expense', data: expenseData, backgroundColor: '#DC2626', borderRadius: 4, maxBarThickness: 36 }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { labels: { color: tickColor, font: { family: 'Inter', weight: '600' } } }
        },
        scales: {
          x: { grid: { display: false }, ticks: { color: tickColor } },
          y: { grid: { color: gridColor }, ticks: { color: tickColor } }
        }
      }
    });
  }

  /* ===========================================================
     Master refresh
  =========================================================== */
  function masterRefresh(){
    renderCards();
    renderTable();
    renderChart();
  }

  /* ===========================================================
     Transactions: add / delete
  =========================================================== */
  function saveTransaction(){
    const description = document.getElementById('txDescription').value.trim();
    const amount = parseFloat(document.getElementById('txAmount').value);
    const date = document.getElementById('txDate').value;
    const category = document.getElementById('txCategory').value;
    const errorEl = document.getElementById('formError');

    if(!description || isNaN(amount) || amount <= 0 || !date || !category){
      errorEl.textContent = 'Please fill in every field with a valid amount before saving.';
      errorEl.style.display = 'block';
      return;
    }
    errorEl.style.display = 'none';

    const tx = {
      id: Date.now(),
      type: currentTxType,
      description,
      amount,
      date,
      category
    };

    const list = loadTransactions();
    list.push(tx);
    saveTransactions(list);

    closeModal();
    masterRefresh();
  }

  function deleteTransaction(id){
    const list = loadTransactions().filter(tx => tx.id !== id);
    saveTransactions(list);
    masterRefresh();
  }

  /* ===========================================================
     Filtering
  =========================================================== */
  function setFilter(filter){
    currentFilter = filter;
    ['filterAll','filterIncome','filterExpense'].forEach(id => document.getElementById(id).classList.remove('active'));
    const map = { all:'filterAll', income:'filterIncome', expense:'filterExpense' };
    document.getElementById(map[filter]).classList.add('active');
    renderTable();
  }

  /* ===========================================================
     Modal
  =========================================================== */
  function openModal(){
    document.getElementById('txDescription').value = '';
    document.getElementById('txAmount').value = '';
    document.getElementById('txDate').value = new Date().toISOString().slice(0,10);
    document.getElementById('txCategory').selectedIndex = 0;
    document.getElementById('formError').style.display = 'none';
    setTransactionType('expense');
    document.getElementById('modalOverlay').classList.add('open');
  }
  function closeModal(){
    document.getElementById('modalOverlay').classList.remove('open');
  }
  function setTransactionType(type){
    currentTxType = type;
    document.querySelectorAll('.type-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.type === type);
    });
  }

  /* ===========================================================
     Page navigation
  =========================================================== */
  function showPage(page){
    document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
    document.getElementById('page-' + page).classList.add('active');
    document.getElementById('navDashboard').classList.toggle('active', page === 'dashboard');
    document.getElementById('navSettings').classList.toggle('active', page === 'settings');
    if(page === 'dashboard') masterRefresh();
  }

  /* ===========================================================
     Settings: profile
  =========================================================== */
  function saveProfile(){
    const name = document.getElementById('settingsName').value.trim();
    const currency = document.getElementById('settingsCurrency').value;
    saveProfileData({ name, currency });
    masterRefresh();
  }
  function populateSettingsForm(){
    const profile = loadProfile();
    document.getElementById('settingsUsername').value = getCurrentUsername() || '';
    document.getElementById('settingsName').value = profile.name || '';
    document.getElementById('settingsCurrency').value = profile.currency || 'USD';
  }

  /* ===========================================================
     Dark mode
  =========================================================== */
  function toggleDarkMode(){
    const enabled = document.getElementById('darkModeToggle').checked;
    document.body.classList.toggle('dark', enabled);
    localStorage.setItem(KEY_DARK, enabled ? 'true' : 'false');
    renderChart();
  }
  function applyDarkModeOnLoad(){
    const enabled = localStorage.getItem(KEY_DARK) === 'true';
    document.body.classList.toggle('dark', enabled);
    document.getElementById('darkModeToggle').checked = enabled;
  }

  /* ===========================================================
     Reset
  =========================================================== */
  function resetAllData(){
    const confirmed = confirm('This will permanently delete every transaction. Continue?');
    if(!confirmed) return;
    saveTransactions([]);
    currentFilter = 'all';
    setFilter('all');
    masterRefresh();
  }

  /* ===========================================================
     Accounts: register / login / logout
  =========================================================== */
  function switchAuthForm(mode){
    const isLogin = mode === 'login';
    document.getElementById('loginForm').style.display = isLogin ? 'block' : 'none';
    document.getElementById('registerForm').style.display = isLogin ? 'none' : 'block';
    document.getElementById('authHeading').textContent = isLogin ? 'Welcome Back' : 'Create Account';
    document.getElementById('authTag').textContent = isLogin ? 'Know where your money goes.' : 'Join FinTrack Pro';
    document.getElementById('loginError').style.display = 'none';
    document.getElementById('registerError').style.display = 'none';
  }

  function showAuthError(id, message){
    const el = document.getElementById(id);
    el.textContent = message;
    el.style.display = 'block';
  }

  async function register(){
    const usernameRaw = document.getElementById('registerUsername').value.trim();
    const username = usernameRaw.toLowerCase();
    const password = document.getElementById('registerPassword').value;

    if(!usernameRaw || !password){
      showAuthError('registerError', 'Please choose a username and password.');
      return;
    }
    if(usernameRaw.length < 3){
      showAuthError('registerError', 'Username must be at least 3 characters.');
      return;
    }
    if(password.length < 6){
      showAuthError('registerError', 'Password must be at least 6 characters.');
      return;
    }

    const users = loadUsers();
    if(users[username]){
      showAuthError('registerError', 'That username is already taken.');
      return;
    }

    const passwordHash = await hashPassword(password, username);
    users[username] = { passwordHash, displayName: usernameRaw, currency: 'USD' };
    saveUsers(users);

    document.getElementById('registerError').style.display = 'none';
    completeLogin(username);
  }

  async function login(){
    const usernameRaw = document.getElementById('loginUsername').value.trim();
    const username = usernameRaw.toLowerCase();
    const password = document.getElementById('loginPassword').value;

    if(!usernameRaw || !password){
      showAuthError('loginError', 'Please enter your username and password.');
      return;
    }

    const users = loadUsers();
    const user = users[username];
    if(!user){
      showAuthError('loginError', 'No account found with that username.');
      return;
    }

    const passwordHash = await hashPassword(password, username);
    if(passwordHash !== user.passwordHash){
      showAuthError('loginError', 'Incorrect password.');
      return;
    }

    document.getElementById('loginError').style.display = 'none';
    completeLogin(username);
  }

  function completeLogin(username){
    localStorage.setItem(KEY_SESSION, username);
    document.getElementById('loginPassword').value = '';
    document.getElementById('registerPassword').value = '';
    document.getElementById('loginOverlay').classList.add('hidden');
    initApp();
  }

  function logout(){
    localStorage.removeItem(KEY_SESSION);
    document.getElementById('loginUsername').value = '';
    document.getElementById('loginPassword').value = '';
    switchAuthForm('login');
    document.getElementById('loginOverlay').classList.remove('hidden');
  }

  /* ===========================================================
     Init
  =========================================================== */
  function initApp(){
    applyDarkModeOnLoad();
    populateSettingsForm();
    masterRefresh();
  }

  document.addEventListener('DOMContentLoaded', () => {
    const username = getCurrentUsername();
    const validSession = username && loadUsers()[username];
    if(validSession){
      document.getElementById('loginOverlay').classList.add('hidden');
    }else{
      if(username) localStorage.removeItem(KEY_SESSION); // stale session, account no longer exists
      switchAuthForm('login');
    }
    initApp();
  });