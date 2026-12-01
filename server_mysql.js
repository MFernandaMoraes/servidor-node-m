const express = require('express');
const mysql = require('mysql2');
const cors = require('cors');
const bcrypt = require('bcryptjs');

const app = express();
const port = 3000;

// Use o cors
app.use(cors());

// Middleware para o Express entender JSON no corpo da requisição (req.body)
app.use(express.json());

// 1. Configura a conexão com o MySQL
const connection = mysql.createConnection({
  host: 'localhost',
  user: 'root',
  password: '',
  database: 'supernovast'
});

// Conecta ao banco de dados
connection.connect((err) => {
  if (err) {
    console.error('Erro ao conectar ao MySQL: ', err.stack);
    return;
  }
  console.log('Conectado ao MySQL com sucesso!');

  // Cria a tabela 'alunos' caso ela não exista
  const createTableQuery = `
    CREATE TABLE IF NOT EXISTS alunos(
      id INT AUTO_INCREMENT PRIMARY KEY,
      nome VARCHAR(255) NOT NULL
    )`;
  connection.query(createTableQuery, (err) => {
    if (err) console.error('Erro ao criar tabela alunos: ', err.stack);
  });

  // Cria a tabela 'roupas' caso ela não exista
  const createTableRoupasQuery = `
    CREATE TABLE IF NOT EXISTS roupas (
      id INT AUTO_INCREMENT PRIMARY KEY,
      nome VARCHAR(255) NOT NULL,
      preco DECIMAL(10, 2) NOT NULL,
      tamanho VARCHAR(50) NOT NULL,
      estilo VARCHAR(100) NOT NULL,
      colecao VARCHAR(100) NOT NULL
    )`;
  connection.query(createTableRoupasQuery, (err) => {
    if (err) console.error('Erro ao criar tabela roupas: ', err.stack);
  });

  // Cria a tabela 'estilo' caso ela não exista (RF01 & RF02)
  const createTableEstiloQuery = `
    CREATE TABLE IF NOT EXISTS estilo (
      id_estilo BIGINT AUTO_INCREMENT PRIMARY KEY,
      nome VARCHAR(100) NOT NULL UNIQUE,
      descricao TEXT
    )`;
  connection.query(createTableEstiloQuery, (err) => {
    if (err) {
      console.error('Erro ao criar tabela estilo: ', err.stack);
      return;
    }

    // Popula estilos iniciais do RF01 sem duplicar registros
    const estilosIniciais = ['streetwear', 'alt', 'classico', 'boho'];
    estilosIniciais.forEach((nomeEstilo) => {
      connection.query(
        `INSERT INTO estilo (nome)
         SELECT ? WHERE NOT EXISTS (SELECT 1 FROM estilo WHERE nome = ?)`,
        [nomeEstilo, nomeEstilo],
        (err) => {
          if (err) console.error(`Erro ao inserir estilo ${nomeEstilo}: `, err.stack);
        }
      );
    });

    // Cria a tabela 'cliente' caso ela não exista (RF01)
    const createTableClienteQuery = `
      CREATE TABLE IF NOT EXISTS cliente (
        id_cliente INT AUTO_INCREMENT PRIMARY KEY,
        nome VARCHAR(255) NOT NULL,
        email VARCHAR(255) NOT NULL UNIQUE,
        telefone VARCHAR(20) NOT NULL,
        senha VARCHAR(255) NOT NULL,
        id_loja INT DEFAULT 1,
        id_estilo_preferido BIGINT NULL,
        is_admin TINYINT(1) NOT NULL DEFAULT 0,
        criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (id_estilo_preferido) REFERENCES estilo(id_estilo) ON DELETE SET NULL
      )`;
    connection.query(createTableClienteQuery, (err) => {
      if (err) {
        console.error('Erro ao criar tabela cliente: ', err.stack);
        return;
      }

      // Garante a coluna is_admin caso a tabela cliente já existisse antes
      connection.query(
        `ALTER TABLE cliente ADD COLUMN is_admin TINYINT(1) NOT NULL DEFAULT 0`,
        (err) => {
          // Ignora erro caso a coluna já exista (ER_DUP_FIELDNAME)
          if (err && err.code !== 'ER_DUP_FIELDNAME') {
            console.error('Erro ao alterar tabela cliente: ', err.stack);
          }
        }
      );

      // Cria a tabela intermediária 'cliente_estilo' (N:N) para perfis de estilo (RF01)
      const createTableClienteEstiloQuery = `
        CREATE TABLE IF NOT EXISTS cliente_estilo (
          id_cliente INT NOT NULL,
          id_estilo BIGINT NOT NULL,
          PRIMARY KEY (id_cliente, id_estilo),
          FOREIGN KEY (id_cliente) REFERENCES cliente(id_cliente) ON DELETE CASCADE,
          FOREIGN KEY (id_estilo) REFERENCES estilo(id_estilo) ON DELETE CASCADE
        )`;
      connection.query(createTableClienteEstiloQuery, (err) => {
        if (err) console.error('Erro ao criar tabela cliente_estilo: ', err.stack);
      });

      // Cria o usuário Admin padrão caso não exista
      bcrypt.hash('admin123', 10).then((hash) => {
        connection.query(
          `INSERT IGNORE INTO cliente (nome, email, telefone, senha, is_admin)
           VALUES ('Admin Aura', 'admin@aura.com', '11999999999', ?, 1)`,
          [hash],
          (err) => {
            if (err) console.error('Erro ao criar admin:', err.stack);
            else console.log('Admin pronto: admin@aura.com / admin123');
          }
        );
      });
    });
  });

  // Cria a tabela 'colecao' caso ela não exista (RF02)
  const createTableColecaoQuery = `
    CREATE TABLE IF NOT EXISTS colecao (
      id_colecao BIGINT AUTO_INCREMENT PRIMARY KEY,
      nome VARCHAR(150) NOT NULL,
      estacao VARCHAR(50),
      ano INT NOT NULL
    )`;
  connection.query(createTableColecaoQuery, (err) => {
    if (err) console.error('Erro ao criar tabela colecao: ', err.stack);
  });
});

/* =========================================================
   RF01 — GESTÃO DE CLIENTES E PERFIS DE ESTILO
   ========================================================= */

// Cadastro de cliente e mapeamento de estilos — POST /cadastro
app.post('/cadastro', async (req, res) => {
  const { nome, email, telefone, senha, estilos, estiloPrincipal } = req.body;

  if (!nome || !email || !telefone || !senha) {
    return res.status(400).json({ erro: 'Preencha todos os campos obrigatórios.' });
  }

  try {
    const senhaHash = await bcrypt.hash(senha, 10);

    // Busca id do estilo principal
    let idEstiloPreferido = null;
    if (estiloPrincipal) {
      const [rows] = await connection.promise().query(
        'SELECT id_estilo FROM estilo WHERE nome = ?',
        [estiloPrincipal]
      );
      if (rows.length) idEstiloPreferido = rows[0].id_estilo;
    }

    // Insere cliente
    const [result] = await connection.promise().query(
      `INSERT INTO cliente (nome, email, telefone, senha, id_estilo_preferido)
       VALUES (?, ?, ?, ?, ?)`,
      [nome, email, telefone, senhaHash, idEstiloPreferido]
    );

    const idCliente = result.insertId;

    // Insere estilos escolhidos (N:N)
    if (Array.isArray(estilos) && estilos.length) {
      const placeholders = estilos
        .map(() => '(?, (SELECT id_estilo FROM estilo WHERE nome = ? LIMIT 1))')
        .join(',');
      const values = [];
      estilos.forEach((e) => values.push(idCliente, e));

      await connection.promise().query(
        `INSERT IGNORE INTO cliente_estilo (id_cliente, id_estilo) VALUES ${placeholders}`,
        values
      );
    }

    return res.status(201).json({
      mensagem: 'Cadastro realizado com sucesso!',
      id_cliente: idCliente
    });
  } catch (err) {
    console.error(err);
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ erro: 'E-mail já cadastrado.' });
    }
    return res.status(500).json({ erro: 'Erro no servidor ao cadastrar.' });
  }
});

// Login de cliente — POST /login
app.post('/login', async (req, res) => {
  const { email, senha } = req.body;

  if (!email || !senha) {
    return res.status(400).json({ erro: 'Informe e-mail e senha.' });
  }

  try {
    const [rows] = await connection.promise().query(
      'SELECT id_cliente, nome, email, senha, is_admin FROM cliente WHERE email = ?',
      [email]
    );

    if (!rows.length) {
      return res.status(401).json({ erro: 'E-mail ou senha inválidos.' });
    }

    const cliente = rows[0];
    const senhaOk = await bcrypt.compare(senha, cliente.senha);

    if (!senhaOk) {
      return res.status(401).json({ erro: 'E-mail ou senha inválidos.' });
    }

    return res.json({
      mensagem: 'Login realizado com sucesso!',
      cliente: {
        id: cliente.id_cliente,
        nome: cliente.nome,
        email: cliente.email,
        is_admin: !!cliente.is_admin
      }
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ erro: 'Erro no servidor ao fazer login.' });
  }
});

// Listagem de clientes com seus perfis de estilo — GET /clientes
app.get('/clientes', async (req, res) => {
  try {
    const [rows] = await connection.promise().query(`
      SELECT 
        c.id_cliente,
        c.nome,
        c.email,
        c.telefone,
        c.is_admin,
        ep.nome AS estilo_principal,
        GROUP_CONCAT(e.nome SEPARATOR ', ') AS estilos_secundarios
      FROM cliente c
      LEFT JOIN estilo ep ON c.id_estilo_preferido = ep.id_estilo
      LEFT JOIN cliente_estilo ce ON c.id_cliente = ce.id_cliente
      LEFT JOIN estilo e ON ce.id_estilo = e.id_estilo
      GROUP BY c.id_cliente
      ORDER BY c.criado_em DESC
    `);
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao buscar clientes.' });
  }
});

/* =========================================================
   ROTAS EXISTENTES (ALUNOS, ROUPAS E RF02)
   ========================================================= */

app.get('/alunos', (req, res) => {
  connection.query('SELECT * FROM alunos', (err, results) => {
    if (err) {
      return res.status(500).json({ erro: 'Erro ao buscar alunos' });
    }
    res.json(results);
  });
});

app.post('/roupas', (req, res) => {
  const { nome, preco, tamanho, estilo, colecao } = req.body;

  const query = 'INSERT INTO roupas (nome, preco, tamanho, estilo, colecao) VALUES (?, ?, ?, ?, ?)';

  connection.query(query, [nome, preco, tamanho, estilo, colecao], (err, results) => {
    if (err) {
      return res.status(500).json({ erro: 'Erro ao cadastrar roupa' });
    }
    res.status(201).json({ mensagem: 'Roupa cadastrada com sucesso', id: results.insertId });
  });
});

app.get('/estilos', (req, res) => {
  connection.query('SELECT * FROM estilo', (err, results) => {
    if (err) {
      return res.status(500).json({ erro: 'Erro ao buscar estilos' });
    }
    res.json(results);
  });
});

app.post('/estilos', (req, res) => {
  const { nome, descricao } = req.body;
  const query = 'INSERT INTO estilo (nome, descricao) VALUES (?, ?)';

  connection.query(query, [nome, descricao], (err, results) => {
    if (err) {
      return res.status(500).json({ erro: 'Erro ao cadastrar estilo' });
    }
  res.status(201).json({ mensagem: 'Estilo cadastrado com sucesso', id: results.insertId });
  });
});

app.get('/colecoes', (req, res) => {
  connection.query('SELECT * FROM colecao', (err, results) => {
    if (err) {
      return res.status(500).json({ erro: 'Erro ao buscar coleções' });
    }
    res.json(results);
  });
});

app.post('/colecoes', (req, res) => {
  const { nome, estacao, ano } = req.body;
  const query = 'INSERT INTO colecao (nome, estacao, ano) VALUES (?, ?, ?)';

  connection.query(query, [nome, estacao, ano], (err, results) => {
    if (err) {
      return res.status(500).json({ erro: 'Erro ao cadastrar coleção' });
  }
    res.status(201).json({ mensagem: 'Coleção cadastrada com sucesso', id: results.insertId });
  });
});

app.listen(port, () => {
  console.log(`Servidor rodando em http://localhost:${port}/`);
});