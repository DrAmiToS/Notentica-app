<?php
declare(strict_types=1);
namespace Notentica;
use PDO;
final class Database {
    public readonly PDO $pdo;
    public readonly string $driver;
    public function __construct(array $settings, Runtime $runtime) {
        $this->driver = $settings['driver'] ?? '';
        $options = [PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_DEFAULT_FETCH_MODE=>PDO::FETCH_ASSOC,PDO::ATTR_EMULATE_PREPARES=>false];
        if ($this->driver==='sqlite') {
            $this->pdo = new PDO('sqlite:'.$runtime->data.'/notes.sqlite', null, null, $options);
            chmod($runtime->data.'/notes.sqlite', 0600);
            $this->pdo->exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
        } elseif ($this->driver==='mysql') {
            $host=$settings['host']??''; $name=$settings['database']??''; $port=$settings['port']??3306;
            $socket=is_string($host)&&preg_match('~\A/(?:var/)?run/(?:[a-zA-Z0-9_-]+/)*mysql[a-zA-Z0-9_-]*\.sock\z~',$host);
            if (!is_string($host)||!$socket&&!preg_match('/\A[a-zA-Z0-9._-]{1,253}\z/', $host)||!is_string($name)||!preg_match('/\A[a-zA-Z0-9_$-]{1,64}\z/', $name)||!is_int($port)||$port<1||$port>65535) throw new Problem('Некорректные параметры MySQL.');
            $endpoint=$socket?"unix_socket=$host":"host=$host;port=$port";
            $this->pdo=new PDO("mysql:$endpoint;dbname=$name;charset=utf8mb4", $settings['username']??'', $settings['password']??'', $options);
        } else throw new Problem('Выберите SQLite или MySQL.');
    }
    public function query(string $sql, array $args=[]): \PDOStatement { $q=$this->pdo->prepare($sql);$q->execute($args);return $q; }
    public function transaction(callable $fn): mixed {
        if($this->pdo->inTransaction())return $fn();
        $this->pdo->beginTransaction();
        try {$result=$fn();$this->pdo->commit();return $result;} catch(\Throwable $e) {if($this->pdo->inTransaction())$this->pdo->rollBack();throw $e;}
    }
    public function initialize(string $instance): void {
        $tables=$this->driver==='sqlite'?$this->query("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'nt_%'")->fetchAll():$this->query("SHOW TABLES LIKE 'nt\\_%'")->fetchAll();
        if($tables)throw new Problem('Таблицы Notentica уже существуют. Выберите пустую базу; существующие данные не изменены.');
        $id=$this->driver==='mysql'?'BIGINT PRIMARY KEY AUTO_INCREMENT':'INTEGER PRIMARY KEY AUTOINCREMENT';
        $large=$this->driver==='mysql'?'LONGTEXT':'TEXT';
        $suffix=$this->driver==='mysql'?' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin':'';
        $schema=[
            "CREATE TABLE nt_meta (name VARCHAR(64) PRIMARY KEY,value TEXT NOT NULL)",
            "CREATE TABLE nt_users (id $id,login VARCHAR(100) NOT NULL UNIQUE,password_hash VARCHAR(255) NOT NULL,recovery_hash CHAR(64) NOT NULL,auth_epoch INTEGER NOT NULL DEFAULT 1)",
            "CREATE TABLE nt_folders (id $id,user_id BIGINT NOT NULL,uuid CHAR(32) NOT NULL UNIQUE,name VARCHAR(255) NOT NULL,pinned INTEGER NOT NULL DEFAULT 0,UNIQUE(id,user_id),FOREIGN KEY(user_id) REFERENCES nt_users(id))",
            "CREATE TABLE nt_notes (id $id,user_id BIGINT NOT NULL,uuid CHAR(32) NOT NULL UNIQUE,folder_id BIGINT NOT NULL,title TEXT NOT NULL,html $large NOT NULL,original_html $large NOT NULL,plain_text $large NOT NULL,version VARCHAR(32) NOT NULL,deleted INTEGER NOT NULL DEFAULT 0,pinned INTEGER NOT NULL DEFAULT 0,UNIQUE(id,user_id),FOREIGN KEY(folder_id,user_id) REFERENCES nt_folders(id,user_id))",
            "CREATE TABLE nt_revisions (id $id,user_id BIGINT NOT NULL,note_id BIGINT NOT NULL,title TEXT NOT NULL,html $large NOT NULL,saved_at VARCHAR(32) NOT NULL,FOREIGN KEY(note_id,user_id) REFERENCES nt_notes(id,user_id))",
        ];
        foreach($schema as $sql)$this->pdo->exec($sql.$suffix);
        $this->pdo->exec('CREATE INDEX nt_notes_owner ON nt_notes(user_id,folder_id,deleted)');
        $this->pdo->exec('CREATE INDEX nt_revisions_note ON nt_revisions(user_id,note_id)');
        $this->query('INSERT INTO nt_meta(name,value) VALUES (?,?)',['instance',$instance]);
        $this->query('INSERT INTO nt_meta(name,value) VALUES (?,?)',['schema','1']);
    }
    public function verifyInstance(string $instance): void {
        if ($this->query('SELECT value FROM nt_meta WHERE name=?',['instance'])->fetchColumn()!==$instance) throw new Problem('Выбрана база другой установки.',503);
        if ($this->query('SELECT value FROM nt_meta WHERE name=?',['schema'])->fetchColumn()!=='1') throw new Problem('Неподдерживаемая версия базы.',503);
    }
}
